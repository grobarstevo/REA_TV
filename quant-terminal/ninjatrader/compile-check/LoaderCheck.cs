// Plays NinjaTrader for the add-on's own version loader (QtHost in QuantTerminalBridge.cs): starts the
// add-on as NinjaTrader does, puts new versions where Quant Terminal puts them, and looks at what answers
// on the port. GitHub runs it on Windows with the .NET Framework NinjaTrader runs on, against the
// stand-ins; it has nothing of NinjaTrader itself.
//   LoaderCheck.exe <QuantTerminalBridge.cs>      QT_STANDIN_DIR: a folder for NinjaTrader's documents
using System;
using System.IO;
using System.Net;
using System.Text.RegularExpressions;
using System.Threading;
using NinjaTrader.NinjaScript;
using NinjaTrader.NinjaScript.AddOns;

public static class LoaderCheck
{
	private static int failed;
	private static void Check(bool ok, string what)
	{
		Console.WriteLine((ok ? "ok      " : "NOT OK  ") + what);
		if (!ok) failed++;
	}
	private static string Get(string path)
	{
		try { using (WebClient c = new WebClient()) return c.DownloadString("http://127.0.0.1:8789" + path); }
		catch (WebException e)
		{
			if (e.Response == null) return ""; // nothing answers
			using (StreamReader r = new StreamReader(e.Response.GetResponseStream())) return r.ReadToEnd();
		}
	}
	private static string Runs() { return Regex.Match(Get("/health"), "\"app\":\"QuantTerminalBridge\",\"version\":\"([^\"]+)\"").Groups[1].Value; }
	private static bool Within(int seconds, Func<bool> yes)
	{
		for (DateTime end = DateTime.UtcNow.AddSeconds(seconds); DateTime.UtcNow < end; Thread.Sleep(200)) if (yes()) return true;
		return yes();
	}
	private static QuantTerminalBridge Started()
	{
		// NinjaTrader makes one just to read its name, then the one that runs
		QuantTerminalBridge named = new QuantTerminalBridge();
		named.SetState(State.SetDefaults);
		QuantTerminalBridge a = new QuantTerminalBridge();
		a.SetState(State.SetDefaults);
		a.SetState(State.Configure);
		a.SetState(State.Active);
		named.SetState(State.Terminated);
		return a;
	}

	public static int Main(string[] args)
	{
		string code = File.ReadAllText(args[0]);
		string own = Regex.Match(code, "Version = \"([^\"]+)\"").Groups[1].Value;
		string dir = Path.Combine(Environment.GetEnvironmentVariable("QT_STANDIN_DIR"), "QuantTerminal");
		string file = Path.Combine(dir, "QuantTerminalBridge.cs");
		Func<string, string> as_ = delegate (string v) { return code.Replace("Version = \"" + own + "\"", "Version = \"" + v + "\""); };
		Action<string> put = delegate (string text) { Directory.CreateDirectory(dir); File.WriteAllText(file, text); };
		if (File.Exists(file)) File.Delete(file);

		QuantTerminalBridge a = Started();
		Check(Within(10, delegate () { return Runs() == own; }), "NinjaTrader's own copy answers (" + own + ")");
		Check(Get("/health").Contains("\"host\":{\"number\":1,\"builtIn\":\"" + own + "\",\"canLoad\":null"), "and says it loads newer ones, not tried yet");
		put(code);
		Check(Within(60, delegate () { return Get("/health").Contains("\"canLoad\":true"); }) && Runs() == own, "its own version in the file: tried out, and nothing changes");
		put(code.Replace("internal sealed class QtBridgeServer", "internal sealed class QtBridgeServer oops"));
		Check(Within(60, delegate () { return Get("/health").Contains("\"canLoad\":false,\"why\":\"it didn't compile"); }) && Runs() == own, "if that can't be compiled here, it says so now");

		put(as_("9.0.1").Replace("Unknown path ", "from 9.0.1: "));
		Check(Within(60, delegate () { return Runs() == "9.0.1"; }), "a newer version takes over, with no editor: runs " + Runs());
		Check(Within(10, delegate () { return Get("/health").Contains("\"load\":{\"version\":\"9.0.1\",\"ok\":true"); }), "and it's said to have loaded");
		Check(Get("/marker").Contains("from 9.0.1"), "its other answers come from it too");

		put(as_("9.0.2"));
		Check(Within(60, delegate () { return Runs() == "9.0.2"; }), "the next one after that, in the same NinjaTrader session");

		put(as_("9.0.3").Replace("internal sealed class QtBridgeServer", "internal sealed class QtBridgeServer oops"));
		Check(Within(60, delegate () { return Get("/health").Contains("\"version\":\"9.0.3\",\"ok\":false"); }), "one that doesn't compile is refused, with the reason: " + Regex.Match(Get("/health"), "\"error\":(.*)\\}\\}").Groups[1].Value);
		Check(Runs() == "9.0.2", "and the one before goes on (" + Runs() + ")");

		put(as_("9.0.4").Replace("l.Start();", "throw new InvalidOperationException(\"no\");").Replace("catch (SocketException e)", "catch (InvalidOperationException e)"));
		DateTime from = DateTime.UtcNow;
		Check(Within(75, delegate () { return Get("/health").Contains("\"version\":\"9.0.4\",\"ok\":false"); }), "one that compiles but never answers is taken out again, within " + (int)(DateTime.UtcNow - from).TotalSeconds + " seconds");
		Check(Runs() == "9.0.2", "and the one before answers again (" + Runs() + ")");

		put("nothing to see here");
		Check(Within(30, delegate () { return Get("/health").Contains("has no version in it"); }) && Runs() == "9.0.2", "a file that isn't the add-on changes nothing");

		put(as_(own));
		Check(Within(30, delegate () { return Runs() == own; }), "back to NinjaTrader's own copy when that version is asked for");

		put(as_("9.0.5"));
		Check(Within(60, delegate () { return Runs() == "9.0.5"; }), "and on again");
		a.SetState(State.Terminated);
		Check(Within(5, delegate () { return Get("/health").Length == 0; }), "NinjaTrader stops the add-on: nothing answers any more");

		QuantTerminalBridge b = Started();
		Check(Within(60, delegate () { return Runs() == "9.0.5"; }), "NinjaTrader starts again: the newer version takes over by itself");

		// NinjaTrader compiles your own scripts: the new copy can start before the old one stops
		b.SetState(State.Terminated);
		QuantTerminalBridge c = Started();
		b.SetState(State.Terminated);
		Check(Within(60, delegate () { return Runs() == "9.0.5"; }), "stopped and started at once: it answers again");
		File.Delete(file);
		c.SetState(State.Terminated);
		QuantTerminalBridge d = Started();
		Check(Within(10, delegate () { return Runs() == own; }), "with the file gone, NinjaTrader's own copy runs");
		Thread.Sleep(7000);
		Check(Runs() == own, "and stays");
		d.SetState(State.Terminated);
		Console.WriteLine(failed == 0 ? "All good." : failed + " not ok.");
		return failed == 0 ? 0 : 1;
	}
}
