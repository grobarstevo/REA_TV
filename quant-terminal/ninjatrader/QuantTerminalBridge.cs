// Quant Terminal Bridge: a NinjaTrader 8 add-on that shares your live CME prices with Quant
// Terminal on this same computer.
//
// What it does
//   Opens a small read-only web service at http://127.0.0.1:8789. Only programs on this computer
//   can reach it, never your network. Quant Terminal asks it for bars, the latest quote and the
//   order book (Level 2), and for today's fills on your accounts, to show your trades on its charts.
//   It can't place, change or cancel orders, and it never sees your logins or passwords.
//
// Install (ninjatrader/README.md has the same steps in plain words)
//   1. Copy this file to Documents\NinjaTrader 8\bin\Custom\AddOns\
//      (node scripts/ninjatrader.js setup does it for you).
//   2. In NinjaTrader: New > NinjaScript Editor, then press F5 to compile.
//   3. New > NinjaScript Output shows "Quant Terminal bridge 1.2.0 listening on http://127.0.0.1:8789".
//
// Your market data
//   Prices come from the data connection you're logged into in NinjaTrader, under your own data
//   agreement. Keep them on your own screen: don't share or rebroadcast them.
//
// Endpoints (GET only, JSON)
//   /health
//   /bars?root=NQ&type=minute&value=5&count=500    type: second, minute or day
//        &merge=plain (default) | adjusted | none     how older contracts join the history
//   /quote?root=NQ
//   /depth?root=NQ&levels=10
//   /fills?since=1766460000000    today's executions on every account, from that time (ms, UTC) on
//   The price ones take instrument=NQ 03-27 in place of root=NQ to pick a contract yourself.
//
// Rolls
//   root=NQ means the front month: the contract NinjaTrader's own rollover dates say is current
//   (Tools > Instruments), looked up again every 10 minutes, so charts move to the new contract on
//   roll day by themselves. History joins the older contracts on: "plain" (TradingView's NQ1!: real
//   prices, a jump at each roll), "adjusted" (NinjaTrader's back-adjusted) or "none" (this contract only).
//
// Written for the C# version NinjaTrader 8 compiles (no string interpolation or ?. operators).

#region Using declarations
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using NinjaTrader.Cbi;
using NinjaTrader.Data;
#endregion

namespace NinjaTrader.NinjaScript.AddOns
{
	public class QuantTerminalBridge : AddOnBase
	{
		// Change this if another program already uses 8789, and set the same port in Quant
		// Terminal's data/feeds.json ("ninjatrader": { "url": "http://127.0.0.1:<port>" }).
		public const int Port = 8789;
		public const string Version = "1.2.0";

		private static readonly object serverLock = new object();
		private static QtBridgeServer server;
		private bool ownsServer;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "Quant Terminal Bridge";
				Description = "Shares live prices, the order book and today's fills with Quant Terminal on this computer. Read-only: it can't trade.";
			}
			else if (State == State.Configure || State == State.Active)
			{
				lock (serverLock)
				{
					if (server == null)
					{
						server = new QtBridgeServer(Port);
						server.Start();
						ownsServer = true;
					}
				}
			}
			else if (State == State.Terminated)
			{
				lock (serverLock)
				{
					if (ownsServer && server != null)
					{
						server.Stop();
						server = null;
						ownsServer = false;
						Log("Quant Terminal bridge stopped");
					}
				}
			}
		}

		internal static void Log(string message)
		{
			try { NinjaTrader.Code.Output.Process(message, PrintTo.OutputTab1); }
			catch { }
		}
	}

	internal sealed class QtBridgeException : Exception
	{
		public readonly int Status;
		public QtBridgeException(int status, string message) : base(message) { Status = status; }
	}

	// ---------- the web service ----------
	internal sealed class QtBridgeServer
	{
		private readonly int port;
		private readonly QtFeeds feeds = new QtFeeds();
		private TcpListener listener;
		private Thread acceptThread;
		private volatile bool running;
		// Requests being answered right now. Each has its own thread, so a chart waiting up to 30
		// seconds for NinjaTrader to load its history can't hold up the quick ones (/health, prices).
		// Above MaxBusy, everything but /health is told "busy, try again" at once.
		private const int MaxBusy = 64;
		private int busy;

		public QtBridgeServer(int port) { this.port = port; }

		public void Start()
		{
			running = true;
			acceptThread = new Thread(AcceptLoop);
			acceptThread.IsBackground = true;
			acceptThread.Name = "QuantTerminalBridge";
			acceptThread.Start();
		}

		public void Stop()
		{
			running = false;
			try { if (listener != null) listener.Stop(); } catch { }
			feeds.Dispose();
		}

		private void AcceptLoop()
		{
			// After a compile NinjaTrader can start the new copy of this add-on before the old copy
			// has let go of the port, so keep trying for half a minute.
			for (int attempt = 0; running && listener == null; attempt++)
			{
				try
				{
					TcpListener l = new TcpListener(IPAddress.Loopback, port);
					l.Start();
					listener = l;
					QuantTerminalBridge.Log("Quant Terminal bridge " + QuantTerminalBridge.Version + " listening on http://127.0.0.1:" + port);
				}
				catch (SocketException e)
				{
					if (attempt >= 30)
					{
						QuantTerminalBridge.Log("Quant Terminal bridge couldn't open port " + port + " (" + e.Message + "). Another program may be using it: change Port at the top of QuantTerminalBridge.cs.");
						return;
					}
					Thread.Sleep(1000);
				}
			}
			while (running)
			{
				TcpClient client;
				try { client = listener.AcceptTcpClient(); }
				catch
				{
					if (!running) break;
					Thread.Sleep(100);
					continue;
				}
				TcpClient accepted = client;
				try
				{
					Thread worker = new Thread(new ThreadStart(delegate () { Serve(accepted); }));
					worker.IsBackground = true;
					worker.Name = "QuantTerminalBridge request";
					worker.Start();
				}
				catch
				{
					try { accepted.Close(); } catch { }
				}
			}
			try { if (listener != null) listener.Stop(); } catch { }
		}

		private void Serve(TcpClient client)
		{
			Interlocked.Increment(ref busy);
			try { Handle(client); }
			finally { Interlocked.Decrement(ref busy); }
		}

		private void Handle(TcpClient client)
		{
			using (client)
			{
				try
				{
					client.ReceiveTimeout = 5000;
					client.SendTimeout = 10000;
					NetworkStream stream = client.GetStream();
					string head = ReadHead(new BufferedStream(stream));
					if (head == null) return;
					string[] lines = head.Split(new string[] { "\r\n" }, StringSplitOptions.None);
					string[] first = lines[0].Split(' ');
					if (first.Length < 3) { Send(stream, 400, Error("Bad request")); return; }
					string host = null;
					bool fromBrowser = false;
					for (int i = 1; i < lines.Length; i++)
					{
						int colon = lines[i].IndexOf(':');
						if (colon <= 0) continue;
						string name = lines[i].Substring(0, colon).Trim().ToLowerInvariant();
						string value = lines[i].Substring(colon + 1).Trim().ToLowerInvariant();
						if (name == "host") host = value;
						if (name == "origin") fromBrowser = true;
					}
					// Only answer requests addressed to this computer by its own name, so a web page
					// can't reach the service through a look-alike domain (DNS rebinding), and refuse
					// requests a web page sends (they carry an Origin header; Quant Terminal's don't).
					if (host != "127.0.0.1:" + port && host != "localhost:" + port) { Send(stream, 403, Error("Requests must be addressed to 127.0.0.1:" + port)); return; }
					if (fromBrowser) { Send(stream, 403, Error("Web pages can't read this service")); return; }
					if (first[0] != "GET") { Send(stream, 405, Error("Only GET requests")); return; }

					string target = first[1];
					string path = target;
					Dictionary<string, string> query = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
					int qi = target.IndexOf('?');
					if (qi >= 0)
					{
						path = target.Substring(0, qi);
						ParseQuery(target.Substring(qi + 1), query);
					}
					if (path != "/health" && Interlocked.CompareExchange(ref busy, 0, 0) > MaxBusy)
					{
						Send(stream, 503, Error("NinjaTrader is busy loading charts. Trying again in a moment."));
						return;
					}
					int status;
					string body = Route(path, query, out status);
					Send(stream, status, body);
				}
				catch (Exception e)
				{
					QuantTerminalBridge.Log("Quant Terminal bridge: " + e.Message);
				}
			}
		}

		private string Route(string path, Dictionary<string, string> q, out int status)
		{
			status = 200;
			try
			{
				if (path == "/health")
					return "{\"ok\":true,\"app\":\"QuantTerminalBridge\",\"version\":" + QtJson.Str(QuantTerminalBridge.Version)
						+ ",\"timeZone\":" + QtJson.Str(QtTime.Zone().Id) + "}";
				if (path == "/bars") return feeds.Bars(q);
				if (path == "/quote") return feeds.Quote(q);
				if (path == "/depth") return feeds.Depth(q);
				if (path == "/fills") return QtAccounts.Fills(q);
				status = 404;
				return Error("Unknown path " + path);
			}
			catch (QtBridgeException e)
			{
				status = e.Status;
				return Error(e.Message);
			}
			catch (Exception e)
			{
				status = 500;
				QuantTerminalBridge.Log("Quant Terminal bridge error: " + e);
				return Error(e.Message);
			}
		}

		private static string Error(string message) { return "{\"error\":" + QtJson.Str(message) + "}"; }

		// The request line and headers, up to the blank line. GET requests have no body.
		private static string ReadHead(Stream s)
		{
			List<byte> buf = new List<byte>(512);
			int match = 0;
			while (buf.Count < 8192)
			{
				int b = s.ReadByte();
				if (b == -1) return null;
				buf.Add((byte)b);
				if ((match % 2 == 0 && b == 13) || (match % 2 == 1 && b == 10)) match++;
				else match = b == 13 ? 1 : 0;
				if (match == 4) return Encoding.ASCII.GetString(buf.ToArray(), 0, buf.Count - 4);
			}
			return null;
		}

		private static void ParseQuery(string qs, Dictionary<string, string> into)
		{
			foreach (string part in qs.Split('&'))
			{
				if (part.Length == 0) continue;
				int eq = part.IndexOf('=');
				string k = eq < 0 ? part : part.Substring(0, eq);
				string v = eq < 0 ? "" : part.Substring(eq + 1);
				into[Uri.UnescapeDataString(k.Replace('+', ' '))] = Uri.UnescapeDataString(v.Replace('+', ' '));
			}
		}

		private static void Send(Stream s, int status, string body)
		{
			byte[] payload = Encoding.UTF8.GetBytes(body);
			string reason = status == 200 ? "OK" : status == 400 ? "Bad Request" : status == 403 ? "Forbidden"
				: status == 404 ? "Not Found" : status == 405 ? "Method Not Allowed" : status == 502 ? "Bad Gateway"
				: status == 503 ? "Service Unavailable" : status == 504 ? "Gateway Timeout" : "Error";
			string head = "HTTP/1.1 " + status + " " + reason + "\r\n"
				+ "Content-Type: application/json; charset=utf-8\r\n"
				+ "Content-Length: " + payload.Length + "\r\n"
				+ "Cache-Control: no-store\r\n"
				+ "Connection: close\r\n\r\n";
			byte[] h = Encoding.ASCII.GetBytes(head);
			s.Write(h, 0, h.Length);
			s.Write(payload, 0, payload.Length);
			s.Flush();
		}
	}

	// ---------- market data ----------
	internal sealed class QtFeeds : IDisposable
	{
		private static readonly Regex RootPattern = new Regex("^[A-Z0-9]{1,6}$");
		private static readonly TimeSpan IdleLimit = TimeSpan.FromMinutes(10);

		private readonly object gate = new object();
		private readonly Dictionary<string, QtBarsFeed> barsFeeds = new Dictionary<string, QtBarsFeed>();
		private readonly Dictionary<string, QtQuoteFeed> quoteFeeds = new Dictionary<string, QtQuoteFeed>();
		private readonly Dictionary<string, QtDepthFeed> depthFeeds = new Dictionary<string, QtDepthFeed>();
		private readonly Dictionary<string, KeyValuePair<DateTime, Instrument>> fronts = new Dictionary<string, KeyValuePair<DateTime, Instrument>>();
		private readonly System.Threading.Timer sweeper;

		public QtFeeds()
		{
			// Every minute, close the subscriptions Quant Terminal hasn't asked for in 10 minutes.
			sweeper = new System.Threading.Timer(delegate { Sweep(); }, null, 60000, 60000);
		}

		public string Bars(Dictionary<string, string> q)
		{
			Instrument instrument = ResolveInstrument(q);
			string typeName = Get(q, "type", "minute").ToLowerInvariant();
			BarsPeriodType type;
			int unitSeconds;
			if (typeName == "second") { type = BarsPeriodType.Second; unitSeconds = 1; }
			else if (typeName == "minute") { type = BarsPeriodType.Minute; unitSeconds = 60; }
			else if (typeName == "day") { type = BarsPeriodType.Day; unitSeconds = 86400; }
			else throw new QtBridgeException(400, "type must be second, minute or day");
			int value = type == BarsPeriodType.Day ? 1 : GetInt(q, "value", 1, 1, 10080);
			int count = GetInt(q, "count", 500, 1, 50000);
			string merge = Get(q, "merge", "plain").ToLowerInvariant();
			// If this line doesn't compile on your NinjaTrader version, delete the MergePolicy lines
			// here and in Ensure(): NinjaTrader then uses its own setting (Tools > Options > Market data).
			MergePolicy policy = merge == "adjusted" ? MergePolicy.MergeBackAdjusted
				: merge == "none" ? MergePolicy.DoNotMerge
				: MergePolicy.MergeNonBackAdjusted;

			string key = instrument.FullName + "|" + typeName + "|" + value + "|" + policy;
			QtBarsFeed feed;
			lock (gate)
			{
				if (!barsFeeds.TryGetValue(key, out feed))
				{
					feed = new QtBarsFeed(instrument, type, value, value * unitSeconds, policy);
					barsFeeds[key] = feed;
				}
				feed.LastUsed = DateTime.UtcNow;
			}
			feed.Ensure(count);
			return "{\"instrument\":" + QtJson.Str(instrument.FullName) + ",\"type\":" + QtJson.Str(typeName)
				+ ",\"value\":" + value + ",\"bars\":" + feed.ToJson(count) + "}";
		}

		public string Quote(Dictionary<string, string> q)
		{
			Instrument instrument = ResolveInstrument(q);
			return "{\"instrument\":" + QtJson.Str(instrument.FullName) + "," + QuoteFor(instrument).ToJsonFields() + "}";
		}

		public string Depth(Dictionary<string, string> q)
		{
			Instrument instrument = ResolveInstrument(q);
			int levels = GetInt(q, "levels", 10, 1, 50);
			QtQuoteFeed quote = QuoteFor(instrument);
			QtDepthFeed depth;
			lock (gate)
			{
				if (!depthFeeds.TryGetValue(instrument.FullName, out depth))
				{
					depth = new QtDepthFeed(instrument);
					depthFeeds[instrument.FullName] = depth;
				}
				depth.LastUsed = DateTime.UtcNow;
			}
			return "{\"instrument\":" + QtJson.Str(instrument.FullName) + ",\"tickSize\":" + QtJson.Num(instrument.MasterInstrument.TickSize)
				+ "," + depth.ToJsonFields(levels) + "," + quote.ToJsonFields() + "}";
		}

		private QtQuoteFeed QuoteFor(Instrument instrument)
		{
			lock (gate)
			{
				QtQuoteFeed feed;
				if (!quoteFeeds.TryGetValue(instrument.FullName, out feed))
				{
					feed = new QtQuoteFeed(instrument);
					quoteFeeds[instrument.FullName] = feed;
				}
				feed.LastUsed = DateTime.UtcNow;
				return feed;
			}
		}

		private Instrument ResolveInstrument(Dictionary<string, string> q)
		{
			string name = Get(q, "instrument", "").Trim();
			if (name.Length > 0)
			{
				Instrument chosen = null;
				try { chosen = Instrument.GetInstrument(name); }
				catch { }
				if (chosen == null) throw new QtBridgeException(404, "NinjaTrader doesn't know the instrument \"" + name + "\"");
				return chosen;
			}
			string root = Get(q, "root", "").Trim().ToUpperInvariant();
			if (!RootPattern.IsMatch(root)) throw new QtBridgeException(400, "Give root=NQ or instrument=NQ 03-27");
			lock (gate)
			{
				KeyValuePair<DateTime, Instrument> hit;
				if (fronts.TryGetValue(root, out hit) && DateTime.UtcNow - hit.Key < TimeSpan.FromMinutes(10)) return hit.Value;
			}
			Instrument front = FrontMonth(root);
			lock (gate) fronts[root] = new KeyValuePair<DateTime, Instrument>(DateTime.UtcNow, front);
			return front;
		}

		// The contract NinjaTrader itself treats as the front month today, from its rollover dates
		// (Tools > Instruments shows them). Any listed contract of the root gives its master instrument.
		private static Instrument FrontMonth(string root)
		{
			DateTime now = DateTime.Now;
			MasterInstrument master = null;
			for (int k = 0; k < 15 && master == null; k++)
			{
				Instrument probe = null;
				try { probe = Instrument.GetInstrument(root + " " + now.AddMonths(k).ToString("MM-yy", CultureInfo.InvariantCulture)); }
				catch { }
				if (probe != null) master = probe.MasterInstrument;
			}
			if (master == null)
				throw new QtBridgeException(404, "NinjaTrader has no futures contract for " + root + ". Check Tools > Instruments in NinjaTrader.");
			DateTime expiry = master.GetNextExpiry(now);
			Instrument front = Instrument.GetInstrument(root + " " + expiry.ToString("MM-yy", CultureInfo.InvariantCulture));
			if (front == null)
				throw new QtBridgeException(404, "NinjaTrader couldn't find the front contract for " + root + ". Pin one in Quant Terminal's data/feeds.json under ninjatrader.contracts.");
			return front;
		}

		private void Sweep()
		{
			DateTime cutoff = DateTime.UtcNow - IdleLimit;
			List<IDisposable> closing = new List<IDisposable>();
			lock (gate)
			{
				foreach (string k in new List<string>(barsFeeds.Keys))
					if (barsFeeds[k].LastUsed < cutoff) { closing.Add(barsFeeds[k]); barsFeeds.Remove(k); }
				foreach (string k in new List<string>(quoteFeeds.Keys))
					if (quoteFeeds[k].LastUsed < cutoff) { closing.Add(quoteFeeds[k]); quoteFeeds.Remove(k); }
				foreach (string k in new List<string>(depthFeeds.Keys))
					if (depthFeeds[k].LastUsed < cutoff) { closing.Add(depthFeeds[k]); depthFeeds.Remove(k); }
			}
			foreach (IDisposable d in closing)
			{
				try { d.Dispose(); } catch { }
			}
		}

		public void Dispose()
		{
			try { sweeper.Dispose(); } catch { }
			List<IDisposable> all = new List<IDisposable>();
			lock (gate)
			{
				foreach (QtBarsFeed f in barsFeeds.Values) all.Add(f);
				foreach (QtQuoteFeed f in quoteFeeds.Values) all.Add(f);
				foreach (QtDepthFeed f in depthFeeds.Values) all.Add(f);
				barsFeeds.Clear();
				quoteFeeds.Clear();
				depthFeeds.Clear();
			}
			foreach (IDisposable d in all)
			{
				try { d.Dispose(); } catch { }
			}
		}

		private static string Get(Dictionary<string, string> q, string key, string fallback)
		{
			string v;
			return q.TryGetValue(key, out v) ? v : fallback;
		}

		private static int GetInt(Dictionary<string, string> q, string key, int fallback, int min, int max)
		{
			int v;
			if (!int.TryParse(Get(q, key, ""), NumberStyles.Integer, CultureInfo.InvariantCulture, out v)) v = fallback;
			return Math.Max(min, Math.Min(max, v));
		}
	}

	internal struct QtBar
	{
		public long Time;
		public double Open, High, Low, Close;
		public long Volume;
	}

	// Bars for one instrument and bar size: history first, then kept up to date tick by tick.
	internal sealed class QtBarsFeed : IDisposable
	{
		public DateTime LastUsed = DateTime.UtcNow;
		private readonly Instrument instrument;
		private readonly BarsPeriodType type;
		private readonly int value;
		private readonly long stepSeconds;
		private readonly MergePolicy mergePolicy;
		private readonly object gate = new object();
		private readonly object loadGate = new object();
		private readonly List<QtBar> bars = new List<QtBar>();
		private volatile BarsRequest request;
		private volatile int loaded;

		public QtBarsFeed(Instrument instrument, BarsPeriodType type, int value, long stepSeconds, MergePolicy mergePolicy)
		{
			this.instrument = instrument;
			this.type = type;
			this.value = value;
			this.stepSeconds = stepSeconds;
			this.mergePolicy = mergePolicy;
		}

		// Loads history (again, with more bars, when more are asked for) and waits for NinjaTrader.
		public void Ensure(int count)
		{
			// Enough bars already, kept up to date tick by tick: answer now, without waiting behind a
			// longer history another chart is loading.
			if (request != null && loaded >= count) return;
			lock (loadGate)
			{
				if (request != null && loaded >= count) return;
				BarsRequest old = request;
				BarsRequest r = new BarsRequest(instrument, count);
				BarsPeriod period = new BarsPeriod();
				period.BarsPeriodType = type;
				period.Value = value;
				r.BarsPeriod = period;
				r.TradingHours = instrument.MasterInstrument.TradingHours;
				r.MergePolicy = mergePolicy;
				r.Update += OnUpdate;

				ManualResetEventSlim done = new ManualResetEventSlim(false);
				ErrorCode code = ErrorCode.NoError;
				string message = null;
				r.Request(delegate(BarsRequest answered, ErrorCode errorCode, string errorMessage)
				{
					code = errorCode;
					message = errorMessage;
					if (errorCode == ErrorCode.NoError)
					{
						lock (gate)
						{
							bars.Clear();
							for (int i = 0; i < answered.Bars.Count; i++)
								Upsert(Make(answered.Bars.GetTime(i), answered.Bars.GetOpen(i), answered.Bars.GetHigh(i),
									answered.Bars.GetLow(i), answered.Bars.GetClose(i), Convert.ToInt64(answered.Bars.GetVolume(i))));
						}
					}
					done.Set();
				});
				if (!done.Wait(30000))
				{
					Close(r);
					throw new QtBridgeException(504, "NinjaTrader took too long to load " + instrument.FullName + ". Is your data connection on?");
				}
				if (code != ErrorCode.NoError)
				{
					Close(r);
					throw new QtBridgeException(502, "NinjaTrader couldn't load " + instrument.FullName + ": " + code + (string.IsNullOrEmpty(message) ? "" : " " + message));
				}
				request = r;
				loaded = count;
				if (old != null) Close(old);
			}
		}

		private void OnUpdate(object sender, BarsUpdateEventArgs e)
		{
			lock (gate)
			{
				for (int i = e.MinIndex; i <= e.MaxIndex; i++)
					Upsert(Make(e.BarsSeries.GetTime(i), e.BarsSeries.GetOpen(i), e.BarsSeries.GetHigh(i),
						e.BarsSeries.GetLow(i), e.BarsSeries.GetClose(i), Convert.ToInt64(e.BarsSeries.GetVolume(i))));
			}
		}

		// NinjaTrader stamps a bar with its closing time in your NinjaTrader time zone. Quant Terminal
		// wants the opening time in UTC, and daily bars on the trading date at UTC midnight. A bar the
		// session cut short (the 4-hour bar from 1pm Chicago, closed at 4pm) comes out an hour early
		// here; Quant Terminal puts it back by its close (lib/feeds.js, ninjaTraderCandles).
		private QtBar Make(DateTime time, double open, double high, double low, double close, long volume)
		{
			QtBar b = new QtBar();
			b.Time = type == BarsPeriodType.Day
				? QtTime.Unix(new DateTime(time.Year, time.Month, time.Day, 0, 0, 0, DateTimeKind.Utc))
				: QtTime.ToUnix(time) - stepSeconds;
			b.Open = open;
			b.High = high;
			b.Low = low;
			b.Close = close;
			b.Volume = volume;
			return b;
		}

		private void Upsert(QtBar b)
		{
			int n = bars.Count;
			if (n == 0 || b.Time > bars[n - 1].Time) { bars.Add(b); return; }
			for (int i = n - 1; i >= 0 && i >= n - 50; i--)
				if (bars[i].Time == b.Time) { bars[i] = b; return; }
		}

		public string ToJson(int count)
		{
			StringBuilder sb = new StringBuilder("[");
			lock (gate)
			{
				for (int i = Math.Max(0, bars.Count - count); i < bars.Count; i++)
				{
					QtBar b = bars[i];
					if (sb.Length > 1) sb.Append(',');
					sb.Append('[').Append(b.Time).Append(',').Append(QtJson.Num(b.Open)).Append(',').Append(QtJson.Num(b.High))
						.Append(',').Append(QtJson.Num(b.Low)).Append(',').Append(QtJson.Num(b.Close)).Append(',').Append(b.Volume).Append(']');
				}
			}
			return sb.Append(']').ToString();
		}

		private void Close(BarsRequest r)
		{
			try { r.Update -= OnUpdate; } catch { }
			try { r.Dispose(); } catch { }
		}

		public void Dispose()
		{
			lock (loadGate)
			{
				if (request != null) Close(request);
				request = null;
			}
		}
	}

	// Last trade, best bid and best ask.
	internal sealed class QtQuoteFeed : IDisposable
	{
		public DateTime LastUsed = DateTime.UtcNow;
		private readonly MarketData data;
		private readonly object gate = new object();
		private double last = double.NaN, bid = double.NaN, ask = double.NaN;
		private long lastSize, bidSize, askSize;
		private long lastTime;

		public QtQuoteFeed(Instrument instrument)
		{
			data = new MarketData(instrument);
			data.Update += OnUpdate;
		}

		private void OnUpdate(object sender, MarketDataEventArgs e)
		{
			lock (gate)
			{
				if (e.MarketDataType == MarketDataType.Last) { last = e.Price; lastSize = e.Volume; lastTime = QtTime.ToUnix(e.Time); }
				else if (e.MarketDataType == MarketDataType.Bid) { bid = e.Price; bidSize = e.Volume; }
				else if (e.MarketDataType == MarketDataType.Ask) { ask = e.Price; askSize = e.Volume; }
			}
		}

		public string ToJsonFields()
		{
			lock (gate)
			{
				return "\"last\":" + QtJson.Num(last) + ",\"lastSize\":" + lastSize + ",\"bid\":" + QtJson.Num(bid) + ",\"bidSize\":" + bidSize
					+ ",\"ask\":" + QtJson.Num(ask) + ",\"askSize\":" + askSize + ",\"time\":" + (lastTime > 0 ? lastTime.ToString(CultureInfo.InvariantCulture) : "null");
			}
		}

		public void Dispose()
		{
			try { data.Update -= OnUpdate; } catch { }
		}
	}

	internal struct QtLevel
	{
		public double Price;
		public long Size;
	}

	// The order book (Level 2): each side's price levels, best first, kept up to date.
	internal sealed class QtDepthFeed : IDisposable
	{
		public DateTime LastUsed = DateTime.UtcNow;
		private readonly MarketDepth<MarketDepthRow> depth;
		private readonly object gate = new object();
		private readonly List<QtLevel> asks = new List<QtLevel>();
		private readonly List<QtLevel> bids = new List<QtLevel>();

		public QtDepthFeed(Instrument instrument)
		{
			depth = new MarketDepth<MarketDepthRow>(instrument);
			depth.Update += OnUpdate;
		}

		private void OnUpdate(object sender, MarketDepthEventArgs e)
		{
			List<QtLevel> side = e.MarketDataType == MarketDataType.Ask ? asks : e.MarketDataType == MarketDataType.Bid ? bids : null;
			if (side == null) return;
			QtLevel level = new QtLevel();
			level.Price = e.Price;
			level.Size = e.Volume;
			int p = e.Position;
			lock (gate)
			{
				if (e.Operation == Operation.Add) { if (p >= 0 && p <= side.Count) side.Insert(p, level); }
				else if (e.Operation == Operation.Update) { if (p >= 0 && p < side.Count) side[p] = level; }
				else if (e.Operation == Operation.Remove) { if (p >= 0 && p < side.Count) side.RemoveAt(p); }
			}
		}

		public string ToJsonFields(int levels)
		{
			lock (gate)
			{
				return "\"bids\":" + Rows(bids, levels) + ",\"asks\":" + Rows(asks, levels);
			}
		}

		private static string Rows(List<QtLevel> side, int levels)
		{
			StringBuilder sb = new StringBuilder("[");
			for (int i = 0; i < side.Count && i < levels; i++)
			{
				if (i > 0) sb.Append(',');
				sb.Append('[').Append(QtJson.Num(side[i].Price)).Append(',').Append(side[i].Size).Append(']');
			}
			return sb.Append(']').ToString();
		}

		public void Dispose()
		{
			try { depth.Update -= OnUpdate; } catch { }
		}
	}

	// ---------- your fills, read-only ----------
	// The executions NinjaTrader holds for this session (Control Center > Executions), on every
	// account. Read when Quant Terminal asks, every few seconds; nothing is subscribed to or changed.
	internal static class QtAccounts
	{
		public static string Fills(Dictionary<string, string> q)
		{
			string raw;
			long since = 0;
			if (q.TryGetValue("since", out raw)) long.TryParse(raw, NumberStyles.Integer, CultureInfo.InvariantCulture, out since);

			List<Account> accounts = new List<Account>();
			lock (Account.All)
			{
				foreach (Account a in Account.All) accounts.Add(a);
			}
			StringBuilder sb = new StringBuilder("{\"fills\":[");
			bool first = true;
			foreach (Account account in accounts)
			{
				string name = account.Name;
				if (string.IsNullOrEmpty(name) || name == "Backtest") continue;
				// copied out first, so the account's own list is held for as short as possible
				List<Execution> fills = new List<Execution>();
				lock (account.Executions)
				{
					foreach (Execution e in account.Executions) fills.Add(e);
				}
				foreach (Execution e in fills)
				{
					if (e == null || e.Instrument == null || e.Quantity == 0) continue;
					long time = QtTime.ToUnix(e.Time) * 1000 + e.Time.Millisecond;
					if (time < since) continue;
					if (!first) sb.Append(',');
					first = false;
					sb.Append("{\"id\":").Append(QtJson.Str(e.ExecutionId))
						.Append(",\"account\":").Append(QtJson.Str(name))
						.Append(",\"sim\":").Append(IsSimulation(name) ? "true" : "false")
						.Append(",\"instrument\":").Append(QtJson.Str(e.Instrument.FullName))
						.Append(",\"side\":").Append(e.MarketPosition == MarketPosition.Long ? "\"B\"" : "\"S\"")
						.Append(",\"qty\":").Append(Math.Abs(e.Quantity).ToString(CultureInfo.InvariantCulture))
						.Append(",\"price\":").Append(QtJson.Num(e.Price))
						.Append(",\"time\":").Append(time.ToString(CultureInfo.InvariantCulture)).Append('}');
				}
			}
			return sb.Append("]}").ToString();
		}

		// NinjaTrader's own practice accounts: Sim101 and the like, and the Playback one. Any other
		// name counts as a real account.
		private static readonly Regex Practice = new Regex("^(Sim|Playback)[0-9]+$");
		public static bool IsSimulation(string name) { return Practice.IsMatch(name); }
	}

	// ---------- helpers ----------
	internal static class QtTime
	{
		private static readonly DateTime Epoch = new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc);

		public static TimeZoneInfo Zone()
		{
			try { return NinjaTrader.Core.Globals.GeneralOptions.TimeZoneInfo ?? TimeZoneInfo.Local; }
			catch { return TimeZoneInfo.Local; }
		}

		public static long Unix(DateTime utc) { return (long)(utc - Epoch).TotalSeconds; }

		// A time in NinjaTrader's time zone (Tools > Options > General) as UTC seconds.
		public static long ToUnix(DateTime local)
		{
			TimeZoneInfo zone = Zone();
			DateTime plain = DateTime.SpecifyKind(local, DateTimeKind.Unspecified);
			try { return Unix(TimeZoneInfo.ConvertTimeToUtc(plain, zone)); }
			catch (ArgumentException)
			{
				// A clock time skipped by a daylight saving change: count it from an hour later.
				return Unix(TimeZoneInfo.ConvertTimeToUtc(plain.AddHours(1), zone)) - 3600;
			}
		}
	}

	internal static class QtJson
	{
		public static string Str(string s)
		{
			StringBuilder sb = new StringBuilder("\"");
			foreach (char c in s ?? "")
			{
				if (c == '"') sb.Append("\\\"");
				else if (c == '\\') sb.Append("\\\\");
				else if (c < 32) sb.Append("\\u").Append(((int)c).ToString("x4", CultureInfo.InvariantCulture));
				else sb.Append(c);
			}
			return sb.Append('"').ToString();
		}

		public static string Num(double d)
		{
			return double.IsNaN(d) || double.IsInfinity(d) ? "null" : d.ToString("R", CultureInfo.InvariantCulture);
		}
	}
}
