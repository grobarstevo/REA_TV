// Quant Terminal Bridge: a NinjaTrader 8 add-on that shares your live CME prices with Quant
// Terminal on this same computer.
//
// What it does
//   Opens a small web service at http://127.0.0.1:8789. Only programs on this computer can reach
//   it, never your network. Quant Terminal asks it for bars, the latest quote and the order book
//   (Level 2), and for today's fills on your accounts, to show your trades on its charts. It never
//   sees your logins or passwords.
//
// Orders
//   Off until you turn them on in Quant Terminal, at this computer, account by account (Settings >
//   Placing orders). Until then it refuses every one. When on, each request must carry the key kept
//   in QuantTerminalOrders.txt in your NinjaTrader 8 folder; delete that file and orders are off.
//   It checks each order again itself: the account, your contract limit, that the price is live and
//   close to the one you saw, and that it hasn't been sent before.
//
// Install (ninjatrader/README.md has the same steps in plain words)
//   1. Copy this file to Documents\NinjaTrader 8\bin\Custom\AddOns\
//      (node scripts/ninjatrader.js setup does it for you).
//   2. In NinjaTrader: New > NinjaScript Editor, then press F5 to compile.
//   3. New > NinjaScript Output shows "Quant Terminal bridge 1.4.2 listening on http://127.0.0.1:8789".
//   From then on it takes newer versions of itself without that editor (see QtHost below).
//
// Your market data
//   Prices come from the data connection you're logged into in NinjaTrader, under your own data
//   agreement. Keep them on your own screen: don't share or rebroadcast them.
//
// Endpoints (JSON). Reading is GET; the last four need the key, and the last three are POST
//   /health
//   /bars?root=NQ&type=minute&value=5&count=500    type: second, minute or day
//        &merge=plain (default) | adjusted | none     how older contracts join the history
//   /quote?root=NQ
//   /depth?root=NQ&levels=10
//   /fills?since=1766460000000    today's executions on every account, from that time (ms, UTC) on
//   /accounts                     the names of your accounts
//   /orders?root=NQ               positions and working orders on the accounts you turned on
//   /order /cancel /flatten       (POST)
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
	internal static class QtAbout
	{
		// Change this if another program already uses 8789, and set the same port in Quant
		// Terminal's data/feeds.json ("ninjatrader": { "url": "http://127.0.0.1:<port>" }).
		public const int Port = 8789;
		public const string Version = "1.4.2";

		public static void Log(string message)
		{
			try { NinjaTrader.Code.Output.Process(message, PrintTo.OutputTab1); }
			catch { }
		}
	}

	// Starts and stops this version, whether NinjaTrader compiled it or the copy before it did (QtHost).
	// QtHost finds these by name, in versions newer than itself too: keep the names and what they take.
	internal static class QtEntry
	{
		private static QtBridgeServer server;

		// host: what /health says about QtHost
		public static void Start(int port, Func<string> host)
		{
			if (server != null) return;
			server = new QtBridgeServer(port, host);
			server.Start();
		}

		public static void Stop()
		{
			QtBridgeServer last = server;
			server = null;
			if (last != null) last.Stop();
		}
	}

#if !QT_LOADED
	// What NinjaTrader itself starts.
	public class QuantTerminalBridge : AddOnBase
	{
		private static readonly object hostLock = new object();
		private static bool started;
		private bool startedIt;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "Quant Terminal Bridge";
				Description = "Shares live prices, the order book and today's fills with Quant Terminal on this computer, and places your orders from it if you turn that on.";
			}
			else if (State == State.Configure || State == State.Active)
			{
				lock (hostLock)
				{
					if (started) return;
					started = startedIt = true;
					QtHost.Start();
				}
			}
			else if (State == State.Terminated)
			{
				lock (hostLock)
				{
					if (!startedIt) return;
					started = startedIt = false;
					QtHost.Stop();
					QtAbout.Log("Quant Terminal bridge stopped");
				}
			}
		}
	}

	// ---------- new versions, without NinjaTrader's editor ----------
	// NinjaTrader compiles a changed add-on only while its NinjaScript Editor window is open. So this one
	// takes newer versions of itself another way: Quant Terminal puts one in
	// Documents\NinjaTrader 8\QuantTerminal\QuantTerminalBridge.cs while futures are closed. This looks there
	// every few seconds, compiles it with the C# compiler that comes with Windows, stops the version
	// that runs and starts that one in its place. One that doesn't compile, or doesn't answer, is left:
	// the version that ran goes on. When NinjaTrader starts, the version it compiled itself comes first,
	// and the one in that file takes over a few seconds later. Delete the file and it stays with its own.
	//
	// Code there runs in NinjaTrader just as code in its AddOns folder does, and whoever can write the
	// one can write the other.
	internal static class QtHost
	{
		public const int Number = 1;
		private const string EntryName = "NinjaTrader.NinjaScript.AddOns.QtEntry";
		private static readonly Regex VersionLine = new Regex("\\bVersion\\s*=\\s*\"([^\"]{1,40})\"");

		private sealed class Copy
		{
			public string Version;
			public Action<int, Func<string>> Start;
			public Action Stop;
		}

		// From one start to the next stop. What belongs to one that was stopped doesn't count any more.
		private sealed class Turn
		{
			public readonly ManualResetEvent Quit = new ManualResetEvent(false);
			public string Seen = "";     // the file as it was when last tried
			public string Settling = ""; // ...and as it was a look ago: still being written when that differs
			public Copy Runs;
			public volatile string Report = "null";
			public volatile string Can = "null,\"why\":null"; // whether it can load versions here at all, once it has tried

			public string Json()
			{
				return "{\"number\":" + Number + ",\"builtIn\":" + QtJson.Str(QtAbout.Version) + ",\"canLoad\":" + Can + ",\"load\":" + Report + "}";
			}
		}

		private static readonly object gate = new object();
		private static Turn turn;

		public static string FilePath() { return Path.Combine(NinjaTrader.Core.Globals.UserDataDir, "QuantTerminal", "QuantTerminalBridge.cs"); }

		private static Copy BuiltIn()
		{
			Copy c = new Copy();
			c.Version = QtAbout.Version;
			c.Start = QtEntry.Start;
			c.Stop = QtEntry.Stop;
			return c;
		}

		public static void Start()
		{
			lock (gate)
			{
				if (turn != null) return;
				Turn mine = turn = new Turn();
				mine.Runs = BuiltIn();
				mine.Runs.Start(QtAbout.Port, mine.Json);
				Thread t = new Thread(delegate ()
				{
					while (!mine.Quit.WaitOne(3000))
					{
						try { Look(mine); }
						catch (Exception e) { QtAbout.Log("Quant Terminal bridge: " + e.Message); }
					}
				});
				t.IsBackground = true;
				t.Name = "QuantTerminalBridge versions";
				t.Start();
			}
		}

		public static void Stop()
		{
			lock (gate)
			{
				if (turn == null) return;
				Turn last = turn;
				turn = null;
				last.Quit.Set();
				Quietly(last.Runs.Stop);
			}
		}

		private static void Quietly(Action act)
		{
			try { act(); }
			catch (Exception e) { QtAbout.Log("Quant Terminal bridge: " + e.Message); }
		}

		private static void Look(Turn mine)
		{
			FileInfo f = new FileInfo(FilePath());
			if (!f.Exists) return;
			string stamp = f.LastWriteTimeUtc.Ticks + ":" + f.Length;
			if (stamp == mine.Seen) return;
			if (stamp != mine.Settling) { mine.Settling = stamp; return; }
			string code = File.ReadAllText(f.FullName, Encoding.UTF8); // (in use: tried again at the next look)
			mine.Seen = stamp;
			Match m = VersionLine.Match(code);
			string version = m.Success ? m.Groups[1].Value : "";
			Copy before = mine.Runs;
			if (version == before.Version)
			{
				Say(mine, version, null);
				if (version == QtAbout.Version) Try(mine, version, code);
				return;
			}
			QtAbout.Log("Quant Terminal bridge: loading version " + version + "...");
			Copy next;
			try
			{
				next = version == QtAbout.Version ? BuiltIn() : Compiled(version, code);
				mine.Can = "true,\"why\":null";
			}
			catch (Exception e)
			{
				Say(mine, version, e is QtBridgeException ? e.Message : e.GetType().Name + ": " + e.Message);
				return;
			}
			string wrong = Swap(mine, before, next);
			if (wrong == null && !Answers(mine, version)) wrong = "it compiled, but didn't answer once it was started";
			if (wrong != null)
			{
				if (Swap(mine, next, before) != null) return; // (stopped meanwhile)
				Answers(mine, before.Version);
			}
			Say(mine, version, wrong);
		}

		// The version NinjaTrader compiled is the one in the file: compiled here too, and left at that, so
		// it's known now and not at the next version whether that works in this NinjaTrader.
		private static void Try(Turn mine, string version, string code)
		{
			try { Compiled(version, code); mine.Can = "true,\"why\":null"; }
			catch (Exception e)
			{
				string why = e is QtBridgeException ? e.Message : e.GetType().Name + ": " + e.Message;
				mine.Can = "false,\"why\":" + QtJson.Str(why.Length > 600 ? why.Substring(0, 600) + "..." : why);
				QtAbout.Log("Quant Terminal bridge: it can't load newer versions by itself here: " + why);
			}
		}

		// The result, for Quant Terminal (/health) and NinjaTrader's Output window.
		private static void Say(Turn mine, string version, string wrong)
		{
			if (mine.Quit.WaitOne(0)) return;
			mine.Report = "{\"version\":" + QtJson.Str(version) + ",\"ok\":" + (wrong == null ? "true" : "false") + ",\"at\":" + QtTime.Unix(DateTime.UtcNow)
				+ ",\"error\":" + (wrong == null ? "null" : QtJson.Str(wrong.Length > 600 ? wrong.Substring(0, 600) + "..." : wrong)) + "}";
			if (wrong != null) QtAbout.Log("Quant Terminal bridge: version " + version + " didn't load, so the one before goes on: " + wrong);
		}

		private static string Swap(Turn mine, Copy from, Copy to)
		{
			lock (gate)
			{
				if (turn != mine) return "NinjaTrader stopped the add-on meanwhile";
				Quietly(from.Stop);
				mine.Runs = to;
				try { to.Start(QtAbout.Port, mine.Json); return null; }
				catch (Exception e) { return "it didn't start: " + (e.InnerException ?? e).Message; }
			}
		}

		// Does this version answer on the port, within 40 seconds? (The one before can take a moment to let
		// go of it. Counted in time, not in tries: on Windows one that nobody answers takes 2 seconds.)
		private static bool Answers(Turn mine, string version)
		{
			System.Diagnostics.Stopwatch since = System.Diagnostics.Stopwatch.StartNew();
			while (since.Elapsed.TotalSeconds < 40)
			{
				try
				{
					using (TcpClient c = new TcpClient())
					{
						c.ReceiveTimeout = c.SendTimeout = 5000;
						c.Connect(IPAddress.Loopback, QtAbout.Port);
						byte[] ask = Encoding.ASCII.GetBytes("GET /health HTTP/1.1\r\nHost: 127.0.0.1:" + QtAbout.Port + "\r\n\r\n");
						NetworkStream s = c.GetStream();
						s.Write(ask, 0, ask.Length);
						if (new StreamReader(s, Encoding.UTF8).ReadToEnd().Contains("\"version\":" + QtJson.Str(version) + ",")) return true;
					}
				}
				catch { } // not yet
				if (mine.Quit.WaitOne(500)) return false;
			}
			return false;
		}

		private static Copy Compiled(string version, string code)
		{
			if (version.Length == 0) throw new QtBridgeException(500, "the file has no version in it");
			System.CodeDom.Compiler.CompilerResults made = Compile(code, false);
			if (made.Errors.HasErrors) made = Compile(code, true); // (a type may need one of the others)
			if (made.Errors.HasErrors)
			{
				List<string> wrong = new List<string>();
				foreach (System.CodeDom.Compiler.CompilerError e in made.Errors)
					if (!e.IsWarning && wrong.Count < 2) wrong.Add("line " + e.Line + ": " + e.ErrorNumber + " " + e.ErrorText);
				throw new QtBridgeException(500, "it didn't compile: " + string.Join("; ", wrong.ToArray()));
			}
			Type entry = made.CompiledAssembly.GetType(EntryName, true);
			System.Reflection.BindingFlags any = System.Reflection.BindingFlags.Static | System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.NonPublic;
			Copy c = new Copy();
			c.Version = version;
			c.Start = (Action<int, Func<string>>)Delegate.CreateDelegate(typeof(Action<int, Func<string>>), entry.GetMethod("Start", any));
			c.Stop = (Action)Delegate.CreateDelegate(typeof(Action), entry.GetMethod("Stop", any));
			return c;
		}

		private static System.CodeDom.Compiler.CompilerResults Compile(string code, bool wide)
		{
			System.CodeDom.Compiler.CompilerParameters how = new System.CodeDom.Compiler.CompilerParameters();
			how.GenerateInMemory = true;
			how.GenerateExecutable = false;
			how.CompilerOptions = "/define:QT_LOADED /optimize+";
			foreach (string path in References(wide)) how.ReferencedAssemblies.Add(path);
			using (Microsoft.CSharp.CSharpCodeProvider compiler = new Microsoft.CSharp.CSharpCodeProvider())
				return compiler.CompileAssemblyFromSource(how, code);
		}

		// The files of the assemblies the add-on uses, as NinjaTrader has them loaded. wide: and of those
		// that these use in turn.
		private static List<string> References(bool wide)
		{
			System.Reflection.Assembly own = typeof(QtHost).Assembly;
			List<System.Reflection.Assembly> use = new List<System.Reflection.Assembly>();
			foreach (Type t in new Type[] { typeof(Uri), typeof(System.Linq.Enumerable), typeof(System.Windows.Application), typeof(System.Windows.Threading.Dispatcher),
				typeof(Instrument), typeof(Account), typeof(BarsRequest), typeof(NinjaTrader.Core.Globals), typeof(NinjaTrader.Code.Output), typeof(NinjaTrader.NinjaScript.AtmStrategy) })
				if (!use.Contains(t.Assembly)) use.Add(t.Assembly);
			Dictionary<string, System.Reflection.Assembly> loaded = new Dictionary<string, System.Reflection.Assembly>(StringComparer.OrdinalIgnoreCase);
			foreach (System.Reflection.Assembly a in AppDomain.CurrentDomain.GetAssemblies())
				if (!a.IsDynamic && a != own) loaded[a.GetName().Name] = a;
			foreach (System.Reflection.Assembly a in wide ? use.ToArray() : new System.Reflection.Assembly[0])
			{
				if (a == own) continue;
				foreach (System.Reflection.AssemblyName n in a.GetReferencedAssemblies())
				{
					System.Reflection.Assembly b;
					if (!loaded.TryGetValue(n.Name, out b) && (n.Name.StartsWith("System") || n.Name.StartsWith("Presentation") || n.Name == "WindowsBase"))
					{
						try { b = System.Reflection.Assembly.Load(n); } catch { }
					}
					if (b != null && b != own && !use.Contains(b)) use.Add(b);
				}
			}
			List<string> paths = new List<string>();
			List<string> names = new List<string>();
			foreach (System.Reflection.Assembly a in use)
			{
				string name = a.GetName().Name.ToLowerInvariant();
				if (name == "mscorlib" || names.Contains(name)) continue; // (the compiler adds that one itself)
				string path = a.IsDynamic ? "" : a.Location;
				if (a == own && string.IsNullOrEmpty(path)) path = Path.Combine(NinjaTrader.Core.Globals.UserDataDir, "bin", "Custom", "NinjaTrader.Custom.dll");
				if (string.IsNullOrEmpty(path) || !File.Exists(path)) continue;
				names.Add(name);
				paths.Add(path);
			}
			return paths;
		}
	}
#endif

	internal sealed class QtBridgeException : Exception
	{
		public readonly int Status;
		public QtBridgeException(int status, string message) : base(message) { Status = status; }
	}

	// ---------- the web service ----------
	internal sealed class QtBridgeServer
	{
		private readonly int port;
		private readonly Func<string> host;
		private readonly QtFeeds feeds = new QtFeeds();
		private readonly QtOrders orders;
		private TcpListener listener;
		private Thread acceptThread;
		private volatile bool running;
		// Requests being answered right now. Each has its own thread, so a chart waiting up to 30
		// seconds for NinjaTrader to load its history can't hold up the quick ones (/health, prices).
		// Above MaxBusy, everything but /health is told "busy, try again" at once.
		private const int MaxBusy = 64;
		private int busy;

		public QtBridgeServer(int port, Func<string> host) { this.port = port; this.host = host; orders = new QtOrders(feeds); }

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
					QtAbout.Log("Quant Terminal bridge " + QtAbout.Version + " listening on http://127.0.0.1:" + port);
				}
				catch (SocketException e)
				{
					if (attempt >= 30)
					{
						QtAbout.Log("Quant Terminal bridge couldn't open port " + port + " (" + e.Message + "). Another program may be using it: change Port at the top of QuantTerminalBridge.cs.");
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
					string key = null;
					bool fromBrowser = false;
					for (int i = 1; i < lines.Length; i++)
					{
						int colon = lines[i].IndexOf(':');
						if (colon <= 0) continue;
						string name = lines[i].Substring(0, colon).Trim().ToLowerInvariant();
						string value = lines[i].Substring(colon + 1).Trim().ToLowerInvariant();
						if (name == "host") host = value;
						if (name == "origin") fromBrowser = true;
						if (name == "x-qt-orders") key = value;
					}
					// Only answer requests addressed to this computer by its own name, so a web page
					// can't reach the service through a look-alike domain (DNS rebinding), and refuse
					// requests a web page sends (they carry an Origin header; Quant Terminal's don't).
					if (host != "127.0.0.1:" + port && host != "localhost:" + port) { Send(stream, 403, Error("Requests must be addressed to 127.0.0.1:" + port)); return; }
					if (fromBrowser) { Send(stream, 403, Error("Web pages can't read this service")); return; }
					string target = first[1];
					string path = target;
					Dictionary<string, string> query = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
					int qi = target.IndexOf('?');
					if (qi >= 0)
					{
						path = target.Substring(0, qi);
						ParseQuery(target.Substring(qi + 1), query);
					}
					bool acts = path == "/order" || path == "/cancel" || path == "/flatten";
					if (first[0] != (acts ? "POST" : "GET")) { Send(stream, 405, Error("Only " + (acts ? "POST" : "GET") + " requests")); return; }
					if (path != "/health" && !acts && path != "/orders" && Interlocked.CompareExchange(ref busy, 0, 0) > MaxBusy)
					{
						Send(stream, 503, Error("NinjaTrader is busy loading charts. Trying again in a moment."));
						return;
					}
					int status;
					string body = Route(path, query, key, out status);
					Send(stream, status, body);
				}
				catch (Exception e)
				{
					QtAbout.Log("Quant Terminal bridge: " + e.Message);
				}
			}
		}

		private string Route(string path, Dictionary<string, string> q, string key, out int status)
		{
			status = 200;
			try
			{
				if (path == "/health")
					return "{\"ok\":true,\"app\":\"QuantTerminalBridge\",\"version\":" + QtJson.Str(QtAbout.Version)
						+ ",\"timeZone\":" + QtJson.Str(QtTime.Zone().Id) + ",\"host\":" + host() + "}";
				if (path == "/bars") return feeds.Bars(q);
				if (path == "/quote") return feeds.Quote(q);
				if (path == "/depth") return feeds.Depth(q);
				if (path == "/fills") return QtAccounts.Fills(q);
				if (path == "/accounts") return QtAccounts.List();
				if (path == "/orders") return orders.State(q, key);
				if (path == "/order") return orders.Place(q, key);
				if (path == "/cancel") return orders.Cancel(q, key);
				if (path == "/flatten") return orders.Flatten(q, key);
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
				QtAbout.Log("Quant Terminal bridge error: " + e);
				return Error(e.Message);
			}
		}

		private static string Error(string message) { return "{\"error\":" + QtJson.Str(message) + "}"; }

		// The request line and headers, up to the blank line. No request here has a body.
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
				: status == 404 ? "Not Found" : status == 405 ? "Method Not Allowed" : status == 409 ? "Conflict" : status == 502 ? "Bad Gateway"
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
		private long pricesBack; // when prices last came back on a connection (ticks, UTC), 0 when they never went

		public QtFeeds()
		{
			// Every minute, close the subscriptions Quant Terminal hasn't asked for in 10 minutes.
			sweeper = new System.Threading.Timer(delegate { Sweep(); }, null, 60000, 60000);
			// A bar request keeps going after the connection drops, but what traded meanwhile never
			// gets into it: each one is loaded again once the connection is back.
			Connection.ConnectionStatusUpdate += OnConnection;
		}

		private void OnConnection(object sender, ConnectionStatusEventArgs e)
		{
			if (e.Status == ConnectionStatus.Connected) Interlocked.Exchange(ref pricesBack, DateTime.UtcNow.Ticks);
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
			// fresh=1: Quant Terminal found a hole or a wrong bar in it, so it's loaded again
			// (not whole: NinjaTrader is slow with it, so these are the bars there are so far)
			bool whole = feed.Ensure(count, Get(q, "fresh", "") == "1", new DateTime(Interlocked.Read(ref pricesBack), DateTimeKind.Utc));
			if (type != BarsPeriodType.Day) feed.KeepUp(QuoteFor(instrument).LastTime, new DateTime(Interlocked.Read(ref pricesBack), DateTimeKind.Utc));
			return "{\"instrument\":" + QtJson.Str(instrument.FullName) + ",\"type\":" + QtJson.Str(typeName)
				+ ",\"value\":" + value + ",\"loaded\":" + feed.LoadedAt + (whole ? "" : ",\"loading\":true") + ",\"bars\":" + feed.ToJson(count) + "}";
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

		internal QtQuoteFeed QuoteFor(Instrument instrument)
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

		internal Instrument ResolveInstrument(Dictionary<string, string> q)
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
			try { Connection.ConnectionStatusUpdate -= OnConnection; } catch { }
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

	// Bars for one instrument and bar size: history first, then kept up to date tick by tick, and
	// loaded again when they can't be right.
	internal sealed class QtBarsFeed : IDisposable
	{
		// One request to NinjaTrader, so an update of one that was replaced isn't taken for the new one's.
		private sealed class Source
		{
			public QtBarsFeed Feed;
			public BarsRequest Request;
			public int Count;
			public bool GivenUp;
			public readonly DateTime Asked = DateTime.UtcNow;
			public readonly ManualResetEventSlim Done = new ManualResetEventSlim(false);
			public ErrorCode Code = ErrorCode.NoError;
			public string Message;
			public void OnUpdate(object sender, BarsUpdateEventArgs e) { Feed.Take(this, e); }
		}

		// Minutes between two tries by itself: a history that stays wrong isn't loaded over and over.
		private static readonly int[] Waits = new int[] { 1, 3, 10, 30, 120 };
		private static readonly SemaphoreSlim OneByOne = new SemaphoreSlim(1);
		// How long an answer waits for NinjaTrader, and how long NinjaTrader gets for a history. Some take
		// longer than an answer can: a busy market's second bars, the first time. That load goes on, and the
		// next time they're asked for it's in, instead of being started again from nothing.
		private const int AnswerMs = 30000;
		private static readonly TimeSpan LoadLimit = TimeSpan.FromMinutes(2);

		public DateTime LastUsed = DateTime.UtcNow;
		private readonly Instrument instrument;
		private readonly BarsPeriodType type;
		private readonly int value;
		private readonly long stepSeconds;
		private readonly MergePolicy mergePolicy;
		private readonly object gate = new object();
		private readonly object loadGate = new object();
		private List<QtBar> bars = new List<QtBar>();
		private Source live;
		private Source coming; // the load that's going on, under gate
		private DateTime emptyAt = DateTime.MinValue; // when NinjaTrader last had no bars at all, under gate
		private volatile bool ready;
		private volatile int loaded;
		private DateTime loadedAt = DateTime.MinValue; // UTC; under gate, like the two below
		private DateTime triedAt = DateTime.MinValue;
		private int tries;
		private int renewing;
		private bool disposed;

		public QtBarsFeed(Instrument instrument, BarsPeriodType type, int value, long stepSeconds, MergePolicy mergePolicy)
		{
			this.instrument = instrument;
			this.type = type;
			this.value = value;
			this.stepSeconds = stepSeconds;
			this.mergePolicy = mergePolicy;
		}

		// When these bars were loaded from NinjaTrader (seconds, UTC).
		public long LoadedAt { get { lock (gate) return loadedAt == DateTime.MinValue ? 0 : QtTime.Unix(loadedAt); } }

		// Loads history (again, with more bars, when more are asked for) and waits for NinjaTrader. False
		// when it's still at it: the bars here are fewer than asked for, or not the fresh ones.
		public bool Ensure(int count, bool fresh, DateTime pricesBack)
		{
			// Enough bars already, kept up to date tick by tick: answer now, without waiting behind a
			// longer history another chart is loading.
			if (ready && loaded >= count && !fresh) return true;
			// (it had nothing a moment ago: not asked twice a second)
			if (!ready) lock (gate) if (DateTime.UtcNow - emptyAt < TimeSpan.FromSeconds(15)) return true;
			DateTime until = DateTime.UtcNow.AddMilliseconds(AnswerMs);
			// one load at a time; behind another one, wait no longer than for an own one
			if (!System.Threading.Monitor.TryEnter(loadGate, AnswerMs)) return Partly();
			try
			{
				// one that took too long for an earlier answer is still going on: wait for that one
				Source going;
				lock (gate) going = coming;
				if (going != null && going.Asked >= pricesBack && !Wait(going, until)) return Partly();
				if (!Idle(pricesBack)) return Partly();
				if (ready && loaded >= count)
				{
					// just loaded for another chart that asked the same: that will do
					if (!fresh || DateTime.UtcNow - Since() < TimeSpan.FromSeconds(20)) return true;
					try { return Load(loaded, true, until); }
					catch (QtBridgeException) { return true; } // what's here still stands
				}
				return Load(count, false, until) || Partly();
			}
			finally { System.Threading.Monitor.Exit(loadGate); }
		}

		// Not loaded in time: what's here, if anything is.
		private bool Partly()
		{
			if (ready) return false;
			throw TooSlow();
		}
		private QtBridgeException TooSlow()
		{
			return new QtBridgeException(504, "NinjaTrader took too long to load " + instrument.FullName + ". Is your data connection on?");
		}

		private DateTime Since() { lock (gate) return loadedAt; }

		// Looked at each time the bars are asked for: after the connection came back, when the last
		// trade belongs in a bar that isn't here, or when the last bar is from later than now, they're
		// loaded again in the background, while the ones here are sent.
		public void KeepUp(long lastTrade, DateTime pricesBack)
		{
			if (!ready) return;
			DateTime now = DateTime.UtcNow;
			lock (gate)
			{
				if (disposed) return;
				// once the first prices are in, and once more when NinjaTrader has had time to fill in its history
				bool back = loadedAt < pricesBack.AddSeconds(5) && now > pricesBack.AddSeconds(5)
					|| loadedAt < pricesBack.AddSeconds(90) && now > pricesBack.AddSeconds(90);
				if (!back)
				{
					long clock = QtTime.Unix(now);
					long end = bars.Count > 0 ? bars[bars.Count - 1].Time + stepSeconds : 0;
					bool behind = lastTrade > clock - 120 && lastTrade > end + Math.Max(60, stepSeconds);
					bool ahead = end - stepSeconds > clock + 90;
					if (!behind && !ahead) { tries = 0; return; }
					DateTime since = triedAt > loadedAt ? triedAt : loadedAt;
					if (now - since < TimeSpan.FromMinutes(Waits[Math.Min(tries, Waits.Length - 1)])) return;
					tries++;
				}
				triedAt = now;
			}
			if (Interlocked.Exchange(ref renewing, 1) == 1) return;
			ThreadPool.QueueUserWorkItem(delegate
			{
				try
				{
					OneByOne.Wait();
					try { lock (loadGate) { if (ready && Idle(pricesBack)) Load(loaded, true, DateTime.UtcNow.AddMilliseconds(AnswerMs)); } }
					finally { OneByOne.Release(); }
				}
				catch (Exception ex) { QtAbout.Log("Quant Terminal bridge: loading " + instrument.FullName + " again didn't work: " + ex.Message); }
				finally { Interlocked.Exchange(ref renewing, 0); }
			});
		}

		// No load is going on that still counts. (Under loadGate.)
		private bool Idle(DateTime pricesBack)
		{
			Source going;
			lock (gate) going = coming;
			if (going == null) return true;
			// (the connection was down meanwhile: that one may never be answered)
			if (going.Asked < pricesBack) { Drop(going); return true; }
			return Wait(going, DateTime.UtcNow);
		}

		// Under loadGate. The bars here stay, and stay up to date, until the new ones are in; true once they
		// are, false when NinjaTrader needs longer than `until`: they come in by themselves then.
		// `again`: asked from your data provider, not from what NinjaTrader has stored: a stored day
		// can be wrong or have a hole, and the provider's answer replaces it there too.
		private bool Load(int count, bool again, DateTime until)
		{
			BarsRequest r = new BarsRequest(instrument, count);
			BarsPeriod period = new BarsPeriod();
			period.BarsPeriodType = type;
			period.Value = value;
			r.BarsPeriod = period;
			r.TradingHours = instrument.MasterInstrument.TradingHours;
			r.MergePolicy = mergePolicy;
			if (again) AskProvider(r);
			Source mine = new Source();
			mine.Feed = this;
			mine.Request = r;
			mine.Count = count;
			r.Update += mine.OnUpdate;
			lock (gate) coming = mine;
			r.Request(delegate(BarsRequest answered, ErrorCode errorCode, string errorMessage)
			{
				Source old = null;
				bool taken = false;
				lock (gate)
				{
					mine.Code = errorCode;
					mine.Message = errorMessage;
					// (no bars at all: NinjaTrader wasn't ready for it, so the next time it's asked again)
					if (errorCode == ErrorCode.NoError && !mine.GivenUp && !disposed && answered.Bars.Count > 0)
					{
						List<QtBar> list = new List<QtBar>(answered.Bars.Count + 16);
						for (int i = 0; i < answered.Bars.Count; i++)
							Upsert(list, Make(answered.Bars.GetTime(i), answered.Bars.GetOpen(i), answered.Bars.GetHigh(i),
								answered.Bars.GetLow(i), answered.Bars.GetClose(i), Convert.ToInt64(answered.Bars.GetVolume(i))));
						old = live;
						live = mine;
						bars = list;
						loadedAt = DateTime.UtcNow;
						loaded = count;
						ready = true;
						taken = true;
					}
					else if (errorCode == ErrorCode.NoError && !mine.GivenUp) emptyAt = DateTime.UtcNow;
					if (coming == mine) coming = null;
				}
				mine.Done.Set();
				// (the ones not taken, and the ones replaced, on a thread of their own: this one is NinjaTrader's)
				Source closing = taken ? old : mine;
				if (closing != null) ThreadPool.QueueUserWorkItem(delegate { Close(closing); });
			});
			return Wait(mine, until);
		}

		private void Drop(Source s)
		{
			lock (gate)
			{
				if (coming == s) coming = null;
				if (live == s) return; // it came just now
				s.GivenUp = true;
			}
			Close(s);
		}

		// Waits for a load: true when its bars are in, false when it's still going on at `until`.
		private bool Wait(Source s, DateTime until)
		{
			double left = (until - DateTime.UtcNow).TotalMilliseconds;
			if (!s.Done.Wait((int)Math.Max(0, Math.Min(AnswerMs, left))))
			{
				if (DateTime.UtcNow - s.Asked < LoadLimit) return false;
				Drop(s); // it never came: the next one starts over
				return true;
			}
			if (s.Code != ErrorCode.NoError)
				throw new QtBridgeException(502, "NinjaTrader couldn't load " + instrument.FullName + ": " + s.Code + (string.IsNullOrEmpty(s.Message) ? "" : " " + s.Message));
			return true;
		}

		// LookupPolicy = Provider, set by name: a NinjaTrader version without it still compiles this
		// file, and loads the history its usual way.
		private static void AskProvider(BarsRequest r)
		{
			try
			{
				System.Reflection.PropertyInfo p = r.GetType().GetProperty("LookupPolicy");
				if (p != null && p.CanWrite && p.PropertyType.IsEnum) p.SetValue(r, Enum.Parse(p.PropertyType, "Provider"), null);
			}
			catch { }
		}

		private void Take(Source from, BarsUpdateEventArgs e)
		{
			lock (gate)
			{
				if (from != live) return;
				for (int i = e.MinIndex; i <= e.MaxIndex; i++)
					Upsert(bars, Make(e.BarsSeries.GetTime(i), e.BarsSeries.GetOpen(i), e.BarsSeries.GetHigh(i),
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

		private static void Upsert(List<QtBar> bars, QtBar b)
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

		private static void Close(Source s)
		{
			try { s.Request.Update -= s.OnUpdate; } catch { }
			try { s.Request.Dispose(); } catch { }
		}

		public void Dispose()
		{
			Source last, going;
			lock (gate)
			{
				disposed = true;
				ready = false;
				last = live;
				live = null;
				going = coming;
				coming = null;
				if (going != null) going.GivenUp = true;
			}
			if (last != null) Close(last);
			if (going != null) Close(going);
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
		private DateTime heard = DateTime.MinValue; // when any price last came in, on this computer's clock

		public double Last { get { lock (gate) return last; } }
		public long LastTime { get { lock (gate) return lastTime; } }
		public double AgeSeconds() { lock (gate) return (DateTime.UtcNow - heard).TotalSeconds; }

		public QtQuoteFeed(Instrument instrument)
		{
			data = new MarketData(instrument);
			data.Update += OnUpdate;
		}

		private void OnUpdate(object sender, MarketDataEventArgs e)
		{
			lock (gate)
			{
				if (e.MarketDataType == MarketDataType.Last || e.MarketDataType == MarketDataType.Bid || e.MarketDataType == MarketDataType.Ask) heard = DateTime.UtcNow;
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

	// ---------- your fills ----------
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

		// The accounts' names, to pick from when you turn orders on.
		public static string List()
		{
			StringBuilder sb = new StringBuilder("{\"accounts\":[");
			bool first = true;
			lock (Account.All)
			{
				foreach (Account a in Account.All)
				{
					if (string.IsNullOrEmpty(a.Name) || a.Name == "Backtest") continue;
					if (!first) sb.Append(',');
					first = false;
					sb.Append("{\"name\":").Append(QtJson.Str(a.Name)).Append(",\"sim\":").Append(IsSimulation(a.Name) ? "true" : "false").Append('}');
				}
			}
			return sb.Append("]}").ToString();
		}

		// NinjaTrader's own practice accounts: Sim101 and the like, and the Playback one. Any other
		// name counts as a real account.
		private static readonly Regex Practice = new Regex("^(Sim|Playback)[0-9]+$");
		public static bool IsSimulation(string name) { return Practice.IsMatch(name); }
	}

	// ---------- your orders ----------
	// Off until you turn it on in Quant Terminal, at this computer (Settings > Placing orders). That
	// writes QuantTerminalOrders.txt in the NinjaTrader 8 folder: a key made for it, and the accounts
	// you picked with the most contracts each may hold. No file, no orders. It's read again whenever it
	// changes, so turning it off works at once.
	internal sealed class QtSwitch
	{
		public sealed class Entry { public string Name; public bool Live; public int Max; }

		public string Key = "";
		private string computer = "";
		public bool Paused;
		public readonly List<Entry> Accounts = new List<Entry>();

		private static readonly object gate = new object();
		private static DateTime stamp;
		private static QtSwitch current;

		public static string FilePath() { return Path.Combine(NinjaTrader.Core.Globals.UserDataDir, "QuantTerminalOrders.txt"); }

		// null: orders are off
		public static QtSwitch Load()
		{
			lock (gate)
			{
				string file = FilePath();
				if (!File.Exists(file)) { current = null; stamp = DateTime.MinValue; return null; }
				DateTime at = File.GetLastWriteTimeUtc(file);
				if (current != null && at == stamp) return current;
				current = null;
				QtSwitch s = new QtSwitch();
				foreach (string raw in File.ReadAllLines(file, Encoding.UTF8))
				{
					string line = raw.Trim();
					if (line.StartsWith("key=")) s.Key = line.Substring(4).Trim();
					else if (line.StartsWith("computer=")) s.computer = line.Substring(9).Trim();
					else if (line == "paused=1") s.Paused = true;
					else if (line.StartsWith("account="))
					{
						// account=<most contracts>|<live or sim>|<name>
						string[] part = line.Substring(8).Split(new char[] { '|' }, 3);
						int max;
						if (part.Length != 3 || !int.TryParse(part[0], NumberStyles.None, CultureInfo.InvariantCulture, out max) || max < 1 || max > 100) continue;
						Entry e = new Entry();
						e.Max = max;
						e.Live = part[1] == "live";
						e.Name = part[2];
						s.Accounts.Add(e);
					}
				}
				if (s.Key.Length < 32) return null; // half written, or not ours
				// Turned on for the computer it was turned on at. OneDrive can carry this folder to another
				// one; orders stay off there.
				if (!SameComputer(s.computer, Environment.MachineName)) return null;
				current = s;
				stamp = at;
				return s;
			}
		}

		// Windows keeps a computer's name to 15 letters here, and longer elsewhere.
		private static bool SameComputer(string a, string b)
		{
			if (string.IsNullOrEmpty(a) || string.IsNullOrEmpty(b)) return false;
			return string.Equals(a.Substring(0, Math.Min(15, a.Length)), b.Substring(0, Math.Min(15, b.Length)), StringComparison.OrdinalIgnoreCase);
		}

		// Compared in full whatever differs, so the time taken says nothing about the key.
		public bool Opens(string key)
		{
			if (key == null || key.Length != Key.Length) return false;
			int diff = 0;
			for (int i = 0; i < key.Length; i++) diff |= key[i] ^ Key[i];
			return diff == 0;
		}
	}

	internal sealed class QtOrders
	{
		private const int FreshSeconds = 10;       // no price for this long: no new orders
		private const int LateMilliseconds = 3000; // a request this old isn't acted on
		private const int GapMilliseconds = 400;   // between two orders on one account
		private const int MostPerMinute = 20;

		private sealed class Sent { public string Id; public string Account; public Order Order; public DateTime When; }

		private readonly QtFeeds feeds;
		private readonly object gate = new object(); // one order at a time, so each sees the one before
		private readonly Dictionary<string, Sent> sent = new Dictionary<string, Sent>();
		private readonly Dictionary<Order, string> refs = new Dictionary<Order, string>();
		private int nextRef;

		public QtOrders(QtFeeds feeds) { this.feeds = feeds; }

		private static QtSwitch Allowed(string key)
		{
			QtSwitch s = QtSwitch.Load();
			if (s == null) throw new QtBridgeException(403, "Placing orders is off");
			if (!s.Opens(key)) throw new QtBridgeException(403, "Wrong key");
			return s;
		}

		private static QtSwitch.Entry Entry(QtSwitch s, string name)
		{
			foreach (QtSwitch.Entry e in s.Accounts) if (e.Name == name) return e;
			throw new QtBridgeException(403, "Orders aren't turned on for that account");
		}

		private static Account Find(string name)
		{
			lock (Account.All)
			{
				foreach (Account a in Account.All) if (a.Name == name) return a;
			}
			return null;
		}
		private static Account Named(string name)
		{
			Account a = Find(name);
			if (a == null) throw new QtBridgeException(409, "NinjaTrader doesn't have that account right now. Is its connection on?");
			return a;
		}
		private static bool Connected(Account a)
		{
			return a.Connection != null && a.Connection.Status == ConnectionStatus.Connected;
		}

		private static List<Order> Working(Account a)
		{
			List<Order> list = new List<Order>();
			lock (a.Orders)
			{
				foreach (Order o in a.Orders) if (o != null && !Order.IsTerminalState(o.OrderState)) list.Add(o);
			}
			return list;
		}
		private static List<Position> Open(Account a)
		{
			List<Position> list = new List<Position>();
			lock (a.Positions)
			{
				foreach (Position p in a.Positions) if (p != null && p.MarketPosition != MarketPosition.Flat && p.Quantity != 0) list.Add(p);
			}
			return list;
		}
		private static int Signed(Position p) { return p.MarketPosition == MarketPosition.Short ? -Math.Abs(p.Quantity) : Math.Abs(p.Quantity); }
		private static bool IsBuy(Order o) { return o.OrderAction == OrderAction.Buy || o.OrderAction == OrderAction.BuyToCover; }

		// What's resting on one side of a market. Orders that cancel each other (a stop and its target)
		// count once: only one of them can fill.
		private static int Resting(List<Order> orders, Instrument instrument, bool buys)
		{
			int total = 0;
			Dictionary<string, int> pairs = new Dictionary<string, int>();
			foreach (Order o in orders)
			{
				if (o.Instrument == null || o.Instrument.FullName != instrument.FullName || IsBuy(o) != buys) continue;
				int left = Math.Max(0, o.Quantity - o.Filled);
				if (string.IsNullOrEmpty(o.Oco)) { total += left; continue; }
				int had;
				pairs.TryGetValue(o.Oco, out had);
				pairs[o.Oco] = Math.Max(had, left);
			}
			foreach (int n in pairs.Values) total += n;
			return total;
		}

		private static double Price(Dictionary<string, string> q, string name)
		{
			string raw;
			double v;
			if (!q.TryGetValue(name, out raw) || !double.TryParse(raw, NumberStyles.Float, CultureInfo.InvariantCulture, out v) || double.IsNaN(v) || double.IsInfinity(v) || v <= 0)
				throw new QtBridgeException(400, "Give a " + name);
			return v;
		}
		private static string Text(Dictionary<string, string> q, string name)
		{
			string raw;
			return q.TryGetValue(name, out raw) ? raw : "";
		}

		public string Place(Dictionary<string, string> q, string key)
		{
			QtSwitch s = Allowed(key);
			if (s.Paused) throw new QtBridgeException(409, "New orders are paused");
			QtSwitch.Entry entry = Entry(s, Text(q, "account"));
			bool sim = QtAccounts.IsSimulation(entry.Name);
			if (!sim && !entry.Live) throw new QtBridgeException(403, "That is a real account, and it's only turned on for simulation");

			string id = Text(q, "id");
			if (id.Length < 8 || id.Length > 64) throw new QtBridgeException(400, "Give an id");
			long at;
			long now = QtTime.UnixMilliseconds();
			if (!long.TryParse(Text(q, "at"), NumberStyles.Integer, CultureInfo.InvariantCulture, out at) || Math.Abs(now - at) > LateMilliseconds)
				throw new QtBridgeException(409, "That order came too late, so it wasn't sent");
			int qty;
			if (!int.TryParse(Text(q, "qty"), NumberStyles.None, CultureInfo.InvariantCulture, out qty) || qty < 1) throw new QtBridgeException(400, "Give a number of contracts");
			string sideText = Text(q, "side");
			if (sideText != "B" && sideText != "S") throw new QtBridgeException(400, "side must be B or S");
			bool buy = sideText == "B";
			string type = Text(q, "type");
			if (type != "market" && type != "limit" && type != "stop") throw new QtBridgeException(400, "type must be market, limit or stop");
			string atm = Text(q, "atm");
			if (atm.Length > 0 && !Templates().Contains(atm)) throw new QtBridgeException(400, "NinjaTrader has no ATM strategy called that");

			Instrument instrument = feeds.ResolveInstrument(q);
			double tick = instrument.MasterInstrument.TickSize;
			double seen = Price(q, "seen");

			lock (gate)
			{
				Sent old;
				if (sent.TryGetValue(id, out old)) throw new QtBridgeException(409, "That order was already sent once"); // never twice
				Account account = Named(entry.Name);
				if (!Connected(account)) throw new QtBridgeException(409, "That account isn't connected in NinjaTrader");
				QtQuoteFeed quote = feeds.QuoteFor(instrument);
				double last = quote.Last;
				if (double.IsNaN(last) || quote.AgeSeconds() > FreshSeconds) throw new QtBridgeException(409, "NinjaTrader has no live price for " + instrument.FullName + " right now, so nothing was sent");
				if (Math.Abs(seen - last) > last * 0.001) throw new QtBridgeException(409, "The price moved: your chart showed " + QtJson.Num(seen) + " and it's " + QtJson.Num(last) + ". Nothing was sent");
				double limit = 0, stop = 0;
				if (type != "market")
				{
					double price = Math.Round(Price(q, "price") / tick) * tick;
					if (Math.Abs(price - last) > last * 0.03) throw new QtBridgeException(400, "That price is more than 3% away from the market. Nothing was sent");
					if (type == "limit") limit = price;
					else
					{
						if (buy ? price <= last : price >= last) throw new QtBridgeException(400, buy ? "A buy stop goes above the price. Nothing was sent" : "A sell stop goes below the price. Nothing was sent");
						stop = price;
					}
				}

				DateTime utc = DateTime.UtcNow;
				int recent = 0;
				foreach (Sent x in sent.Values)
				{
					if (x.Account != entry.Name) continue;
					double ago = (utc - x.When).TotalMilliseconds;
					if (ago < GapMilliseconds) throw new QtBridgeException(409, "Too quick after the last one. Nothing was sent");
					if (ago < 60000) recent++;
				}
				if (recent >= MostPerMinute) throw new QtBridgeException(409, "More than " + MostPerMinute + " orders in a minute. Nothing was sent");

				// The most contracts this account may hold in one market, on either side, with whatever is
				// resting counted as if it filled.
				int position = 0;
				foreach (Position p in Open(account)) if (p.Instrument != null && p.Instrument.FullName == instrument.FullName) position += Signed(p);
				int signed = buy ? position : -position;
				if (signed + Resting(Working(account), instrument, buy) + qty > entry.Max)
					throw new QtBridgeException(409, "That would go over your limit of " + entry.Max + " on this account. Nothing was sent");

				OrderType orderType = type == "market" ? OrderType.Market : type == "limit" ? OrderType.Limit : OrderType.StopMarket;
				// an ATM strategy only takes an order named "Entry"
				Order order = account.CreateOrder(instrument, buy ? OrderAction.Buy : OrderAction.Sell, orderType, OrderEntry.Manual, TimeInForce.Day,
					qty, limit, stop, string.Empty, atm.Length > 0 ? "Entry" : "Quant Terminal", NinjaTrader.Core.Globals.MaxDate, null);
				if (order == null) throw new QtBridgeException(409, "NinjaTrader didn't make the order. Nothing was sent");
				// written down before it goes, so whatever happens next it can't go a second time
				Sent rec = new Sent();
				rec.Id = id;
				rec.Account = entry.Name;
				rec.Order = order;
				rec.When = utc;
				Forget(utc);
				sent[id] = rec;
				QtAbout.Log("Quant Terminal order: " + (buy ? "buy " : "sell ") + qty + " " + instrument.FullName + " " + type + " on " + entry.Name + (atm.Length > 0 ? " with " + atm : ""));
				if (atm.Length > 0) StartAtm(atm, order);
				else account.Submit(new Order[] { order });
				return "{\"sent\":true,\"order\":" + SentJson(rec) + "}";
			}
		}

		// NinjaTrader starts ATM strategies from its window thread.
		private static void StartAtm(string template, Order order)
		{
			System.Windows.Threading.Dispatcher d = System.Windows.Application.Current == null ? null : System.Windows.Application.Current.Dispatcher;
			if (d == null || d.CheckAccess()) NinjaTrader.NinjaScript.AtmStrategy.StartAtmStrategy(template, order);
			else d.Invoke(new Action(delegate () { NinjaTrader.NinjaScript.AtmStrategy.StartAtmStrategy(template, order); }));
		}

		public string Cancel(Dictionary<string, string> q, string key)
		{
			QtSwitch s = Allowed(key);
			Account account = Named(Entry(s, Text(q, "account")).Name);
			string reference = Text(q, "ref");
			foreach (Order o in Working(account))
			{
				if (Ref(o) != reference) continue;
				QtAbout.Log("Quant Terminal: cancel " + o.Name + " on " + account.Name);
				account.Cancel(new Order[] { o });
				return "{\"asked\":1}";
			}
			throw new QtBridgeException(404, "That order isn't working any more");
		}

		// Cancels every order and closes the position, in one market or in all of them. It works while new
		// orders are paused, and with no live price. root=NQ is every month of it, so a position still in
		// last month's contract after a roll isn't left behind; instrument=NQ 03-27 is that one only.
		public string Flatten(Dictionary<string, string> q, string key)
		{
			QtSwitch s = Allowed(key);
			Account account = Named(Entry(s, Text(q, "account")).Name);
			bool all = Text(q, "all") == "1";
			string month = Text(q, "instrument").Trim().Length > 0 ? feeds.ResolveInstrument(q).FullName : null;
			string root = Text(q, "root").Trim();
			if (!all && month == null && root.Length == 0) throw new QtBridgeException(400, "Give root=NQ, instrument=NQ 03-27 or all=1");
			Dictionary<string, Instrument> found = new Dictionary<string, Instrument>();
			foreach (Position p in Open(account)) if (p.Instrument != null) found[p.Instrument.FullName] = p.Instrument;
			foreach (Order o in Working(account)) if (o.Instrument != null) found[o.Instrument.FullName] = o.Instrument;
			List<Instrument> list = new List<Instrument>();
			foreach (Instrument i in found.Values)
				if (all || (month != null ? i.FullName == month : string.Equals(i.MasterInstrument.Name, root, StringComparison.OrdinalIgnoreCase))) list.Add(i);
			QtAbout.Log("Quant Terminal: flatten " + (all ? "everything" : month ?? root) + " on " + account.Name);
			if (list.Count > 0) account.Flatten(list);
			return "{\"asked\":" + list.Count + "}";
		}

		public string State(Dictionary<string, string> q, string key)
		{
			QtSwitch s = Allowed(key);
			StringBuilder sb = new StringBuilder("{\"on\":true,\"paused\":").Append(s.Paused ? "true" : "false");
			if (Text(q, "root").Length > 0 || Text(q, "instrument").Length > 0)
			{
				Instrument instrument = feeds.ResolveInstrument(q);
				QtQuoteFeed quote = feeds.QuoteFor(instrument);
				sb.Append(",\"quote\":{\"instrument\":").Append(QtJson.Str(instrument.FullName)).Append(",\"tick\":").Append(QtJson.Num(instrument.MasterInstrument.TickSize))
					.Append(",\"live\":").Append(!double.IsNaN(quote.Last) && quote.AgeSeconds() <= FreshSeconds ? "true" : "false").Append(',').Append(quote.ToJsonFields()).Append('}');
			}
			sb.Append(",\"atms\":[");
			bool first = true;
			foreach (string t in Templates()) { if (!first) sb.Append(','); first = false; sb.Append(QtJson.Str(t)); }
			sb.Append("],\"accounts\":[");
			first = true;
			foreach (QtSwitch.Entry e in s.Accounts)
			{
				Account a = Find(e.Name);
				if (!first) sb.Append(',');
				first = false;
				sb.Append("{\"name\":").Append(QtJson.Str(e.Name)).Append(",\"sim\":").Append(QtAccounts.IsSimulation(e.Name) ? "true" : "false")
					.Append(",\"max\":").Append(e.Max).Append(",\"connected\":").Append(a != null && Connected(a) ? "true" : "false").Append(",\"positions\":[");
				if (a != null)
				{
					bool one = true;
					foreach (Position p in Open(a))
					{
						if (p.Instrument == null) continue;
						if (!one) sb.Append(',');
						one = false;
						double pnl = double.NaN;
						try { pnl = p.GetUnrealizedProfitLoss(PerformanceUnit.Currency); } catch { }
						sb.Append("{\"instrument\":").Append(QtJson.Str(p.Instrument.FullName)).Append(",\"qty\":").Append(Signed(p))
							.Append(",\"avg\":").Append(QtJson.Num(p.AveragePrice)).Append(",\"pnl\":").Append(QtJson.Num(pnl)).Append('}');
					}
				}
				sb.Append("],\"orders\":[");
				if (a != null)
				{
					bool one = true;
					foreach (Order o in Working(a))
					{
						if (o.Instrument == null) continue;
						if (!one) sb.Append(',');
						one = false;
						sb.Append("{\"ref\":").Append(QtJson.Str(Ref(o))).Append(",\"instrument\":").Append(QtJson.Str(o.Instrument.FullName))
							.Append(",\"side\":").Append(IsBuy(o) ? "\"B\"" : "\"S\"").Append(",\"type\":").Append(QtJson.Str(o.OrderType.ToString()))
							.Append(",\"qty\":").Append(o.Quantity).Append(",\"filled\":").Append(o.Filled)
							.Append(",\"limit\":").Append(QtJson.Num(o.LimitPrice)).Append(",\"stop\":").Append(QtJson.Num(o.StopPrice))
							.Append(",\"state\":").Append(QtJson.Str(o.OrderState.ToString())).Append(",\"name\":").Append(QtJson.Str(o.Name)).Append('}');
					}
				}
				sb.Append("]}");
			}
			sb.Append("],\"sent\":[");
			first = true;
			lock (gate)
			{
				Forget(DateTime.UtcNow);
				foreach (Sent x in sent.Values) { if (!first) sb.Append(','); first = false; sb.Append(SentJson(x)); }
			}
			return sb.Append("]}").ToString();
		}

		private static string SentJson(Sent x)
		{
			return "{\"id\":" + QtJson.Str(x.Id) + ",\"account\":" + QtJson.Str(x.Account) + ",\"state\":" + QtJson.Str(x.Order.OrderState.ToString())
				+ ",\"filled\":" + x.Order.Filled + ",\"avg\":" + QtJson.Num(x.Order.AverageFillPrice) + "}";
		}

		// What was sent is remembered for an hour, so its id can't be used again while it could matter.
		private void Forget(DateTime utc)
		{
			List<string> gone = new List<string>();
			foreach (KeyValuePair<string, Sent> x in sent) if ((utc - x.Value.When).TotalHours > 1) gone.Add(x.Key);
			foreach (string id in gone) sent.Remove(id);
		}

		// A short name for an order, for cancelling it. NinjaTrader's own OrderId can change.
		private string Ref(Order o)
		{
			lock (refs)
			{
				string r;
				if (refs.TryGetValue(o, out r)) return r;
				if (refs.Count > 500)
				{
					List<Order> done = new List<Order>();
					foreach (Order x in refs.Keys) if (Order.IsTerminalState(x.OrderState)) done.Add(x);
					foreach (Order x in done) refs.Remove(x);
				}
				r = "o" + (++nextRef).ToString(CultureInfo.InvariantCulture);
				refs[o] = r;
				return r;
			}
		}

		// Your ATM strategies (the ones Chart Trader lists), by name.
		private static List<string> Templates()
		{
			List<string> names = new List<string>();
			try
			{
				string dir = Path.Combine(NinjaTrader.Core.Globals.UserDataDir, "templates", "AtmStrategy");
				if (Directory.Exists(dir)) foreach (string f in Directory.GetFiles(dir, "*.xml")) names.Add(Path.GetFileNameWithoutExtension(f));
				names.Sort(StringComparer.OrdinalIgnoreCase);
			}
			catch { }
			return names;
		}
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
		public static long UnixMilliseconds() { return (long)(DateTime.UtcNow - Epoch).TotalMilliseconds; }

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
