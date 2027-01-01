// Plays a NinjaTrader that is slow with its history, for the add-on's /bars (QtBarsFeed in
// QuantTerminalBridge.cs): a load that takes longer than an answer can wait has to go on and be there
// the next time. GitHub runs it on Windows after LoaderCheck.cs, against the same stand-ins.
//   BarsCheck.exe      (about two minutes: an answer waits 30 seconds)
using System;
using System.IO;
using System.Net;
using System.Text.RegularExpressions;
using System.Threading;
using NinjaTrader.Cbi;
using NinjaTrader.Data;
using NinjaTrader.NinjaScript;
using NinjaTrader.NinjaScript.AddOns;

public static class BarsCheck
{
	private static int failed;
	private static void Check(bool ok, string what)
	{
		Console.WriteLine((ok ? "ok      " : "NOT OK  ") + what);
		if (!ok) failed++;
	}
	private sealed class Slow : WebClient
	{
		protected override WebRequest GetWebRequest(Uri u) { WebRequest r = base.GetWebRequest(u); r.Timeout = 60000; return r; }
	}
	private static int seconds; // what the last answer took
	private static string Get(string path)
	{
		DateTime from = DateTime.UtcNow;
		try { using (Slow c = new Slow()) return c.DownloadString("http://127.0.0.1:8789" + path); }
		catch (WebException e)
		{
			if (e.Response == null) return "";
			using (StreamReader r = new StreamReader(e.Response.GetResponseStream())) return (int)((HttpWebResponse)e.Response).StatusCode + " " + r.ReadToEnd();
		}
		finally { seconds = (int)(DateTime.UtcNow - from).TotalSeconds; }
	}
	private static string Bars(string root, int value, int count, string more) { return Get("/bars?instrument=" + root + "%2003-27&type=minute&value=" + value + "&count=" + count + more); }
	private static int Rows(string answer) { return Regex.Matches(answer, "\\[\\d+,").Count; }

	public static int Main()
	{
		StandInHistory.Delay = delegate (BarsRequest r) { return 100; };
		QuantTerminalBridge a = new QuantTerminalBridge();
		a.SetState(State.SetDefaults);
		a.SetState(State.Configure);
		a.SetState(State.Active);
		for (int i = 0; i < 50 && !Get("/health").Contains("\"ok\":true"); i++) Thread.Sleep(200);

		string s = Bars("NQ", 5, 300, "");
		Check(Rows(s) == 300 && !s.Contains("loading") && seconds < 5, "a quick one comes at once, all 300 bars");
		Check(Rows(Bars("NQ", 5, 200, "")) == 200 && StandInHistory.Asked == 1, "fewer of them: NinjaTrader isn't asked again");

		// 2,200 bars take 45 seconds
		StandInHistory.Delay = delegate (BarsRequest r) { return 45000; };
		s = Bars("NQ", 5, 2200, "");
		Check(Rows(s) == 300 && s.Contains("\"loading\":true") && seconds >= 29 && seconds <= 34, "a slow longer one: the bars there are, marked as loading, after " + seconds + " seconds");
		s = Bars("NQ", 5, 5, "");
		Check(Rows(s) == 5 && !s.Contains("loading") && seconds < 3, "the newest few still come at once meanwhile");
		s = Bars("NQ", 5, 2200, "");
		Check(Rows(s) == 2200 && !s.Contains("loading") && seconds >= 8 && seconds <= 20, "asked again: all 2,200, " + seconds + " seconds later");
		Check(StandInHistory.Asked == 2, "from the same load, not a new one (" + StandInHistory.Asked + " in all)");

		// nothing there yet, and it's slow
		s = Bars("MNQ", 5, 2200, "");
		Check(s.StartsWith("504 ") && seconds >= 29 && seconds <= 34, "the first one slow, with nothing to show: it says so after " + seconds + " seconds");
		s = Bars("MNQ", 5, 2200, "");
		Check(Rows(s) == 2200 && StandInHistory.Asked == 3, "and it's there the next time, from that same load");
		s = Bars("MNQ", 5, 2200, "&fresh=1");
		Check(Rows(s) == 2200 && StandInHistory.Asked == 3, "loaded again right after: not needed");

		// NinjaTrader wasn't ready: no bars at all, and no error
		StandInHistory.Delay = delegate (BarsRequest r) { return 100; };
		StandInHistory.Size = delegate (BarsRequest r) { return 0; };
		Check(Bars("ES", 1, 100, "").Contains("\"bars\":[]"), "nothing at all to send: an empty answer");
		Check(Bars("ES", 1, 100, "").Contains("\"bars\":[]") && StandInHistory.Asked == 4, "asked again at once: not loaded twice a second");
		StandInHistory.Size = delegate (BarsRequest r) { return r.BarsBack; };
		Thread.Sleep(15500);
		Check(Rows(Bars("ES", 1, 100, "")) == 100, "15 seconds later it's loaded again, and there they are");

		StandInHistory.Code = ErrorCode.Panic;
		Check(Bars("GC", 1, 100, "").StartsWith("502 "), "an error of NinjaTrader's is passed on");
		StandInHistory.Code = ErrorCode.NoError;
		Check(Rows(Bars("GC", 1, 100, "")) == 100, "and the next one works");

		a.SetState(State.Terminated);
		Console.WriteLine(failed == 0 ? "All good." : failed + " not ok.");
		return failed == 0 ? 0 : 1;
	}
}
