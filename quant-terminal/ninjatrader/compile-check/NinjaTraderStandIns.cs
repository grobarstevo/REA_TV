// Stand-ins for the parts of NinjaTrader 8 the add-on uses: names and signatures, and hardly anything works.
// GitHub compiles QuantTerminalBridge.cs against them on every change (.github/workflows/tests.yml),
// with the old C# 5 compiler that comes with Windows, so a mistake in the add-on's own code shows up
// there and not in your NinjaTrader. It can't show whether NinjaTrader itself agrees with these
// signatures: they follow NinjaTrader's documentation. Never copied to NinjaTrader.
using System;
using System.Collections.Generic;
using System.Collections.ObjectModel;
using System.Threading;

namespace NinjaTrader.Cbi
{
	public enum OrderAction { Buy, BuyToCover, Sell, SellShort }
	public enum OrderType { Limit, Market, MIT, StopLimit, StopMarket }
	public enum OrderEntry { Automated, Manual }
	public enum TimeInForce { Day, Gtc, Gtd, Ioc, Opg }
	public enum OrderState { Accepted, Cancelled, Filled, Initialized, PartFilled, Rejected, Submitted, Unknown, Working }
	public enum MarketPosition { Long, Short, Flat }
	public enum ConnectionStatus { Connected, Connecting, Disconnected, ConnectionLost, Disconnecting }
	public enum PerformanceUnit { Currency, Percent, Pips, Points, Ticks }
	public enum ErrorCode { NoError, Panic }
	public enum MergePolicy { DoNotMerge, MergeBackAdjusted, MergeNonBackAdjusted, UseGlobalSettings }
	public enum Operation { Add, Remove, Update }
	public class CustomOrder { }

	public class ConnectionStatusEventArgs : EventArgs { public Connection Connection { get { return null; } } public ConnectionStatus Status { get { return ConnectionStatus.Disconnected; } } }
	public class Connection
	{
		public ConnectionStatus Status { get { return ConnectionStatus.Disconnected; } }
		public static event EventHandler<ConnectionStatusEventArgs> ConnectionStatusUpdate { add { } remove { } }
	}

	public class MasterInstrument
	{
		public string Name { get { return ""; } }
		public double TickSize { get { return 0.25; } }
		public NinjaTrader.Data.TradingHours TradingHours { get { return null; } }
		public DateTime GetNextExpiry(DateTime after) { return after; }
	}
	public class Instrument
	{
		private string name = "";
		public string FullName { get { return name; } }
		public MasterInstrument MasterInstrument { get { return new MasterInstrument(); } }
		// (none is known, but for BarsCheck.cs)
		public static Instrument GetInstrument(string name) { return NinjaTrader.Data.StandInHistory.Delay == null ? null : new Instrument { name = name }; }
	}

	public class Order
	{
		public string Name { get { return ""; } }
		public Instrument Instrument { get { return null; } }
		public OrderAction OrderAction { get { return OrderAction.Buy; } }
		public OrderType OrderType { get { return OrderType.Market; } }
		public OrderState OrderState { get { return OrderState.Unknown; } }
		public int Quantity { get { return 0; } }
		public int Filled { get { return 0; } }
		public double AverageFillPrice { get { return 0; } }
		public double LimitPrice { get { return 0; } }
		public double StopPrice { get { return 0; } }
		public string Oco { get { return ""; } }
		public static bool IsTerminalState(OrderState state) { return false; }
	}
	public class Position
	{
		public Instrument Instrument { get { return null; } }
		public MarketPosition MarketPosition { get { return MarketPosition.Flat; } }
		public int Quantity { get { return 0; } }
		public double AveragePrice { get { return 0; } }
		public double GetUnrealizedProfitLoss(PerformanceUnit unit, double price = double.MinValue) { return 0; }
	}
	public class Execution
	{
		public string ExecutionId { get { return ""; } }
		public Instrument Instrument { get { return null; } }
		public MarketPosition MarketPosition { get { return MarketPosition.Long; } }
		public int Quantity { get { return 0; } }
		public double Price { get { return 0; } }
		public DateTime Time { get { return DateTime.MinValue; } }
	}
	public class Account
	{
		public static Collection<Account> All { get { return null; } }
		public string Name { get { return ""; } }
		public Connection Connection { get { return null; } }
		public Collection<Order> Orders { get { return null; } }
		public Collection<Position> Positions { get { return null; } }
		public Collection<Execution> Executions { get { return null; } }
		public Order CreateOrder(Instrument instrument, OrderAction action, OrderType orderType, OrderEntry orderEntry, TimeInForce timeInForce,
			int quantity, double limitPrice, double stopPrice, string oco, string name, DateTime gtd, CustomOrder customOrder) { return null; }
		public void Submit(IEnumerable<Order> orders) { }
		public void Cancel(IEnumerable<Order> orders) { }
		public void Flatten(ICollection<Instrument> instruments) { }
	}
}

namespace NinjaTrader.Data
{
	using NinjaTrader.Cbi;
	public enum MarketDataType { Ask, Bid, Last, DailyHigh, DailyLow, DailyVolume, LastClose, Opening, OpenInterest, Settlement, Unknown }
	public enum BarsPeriodType { Tick, Volume, Range, Second, Minute, Day, Week, Month, Year }
	public class TradingHours { }
	public class BarsPeriod { public BarsPeriodType BarsPeriodType { get; set; } public int Value { get; set; } }

	public class MarketDataEventArgs : EventArgs
	{
		public MarketDataType MarketDataType { get { return MarketDataType.Last; } }
		public double Price { get { return 0; } }
		public long Volume { get { return 0; } }
		public DateTime Time { get { return DateTime.MinValue; } }
	}
	public class MarketData
	{
		public MarketData(Instrument instrument) { }
		public event EventHandler<MarketDataEventArgs> Update { add { } remove { } }
	}
	public class MarketDepthRow { }
	public class MarketDepthEventArgs : EventArgs
	{
		public MarketDataType MarketDataType { get { return MarketDataType.Ask; } }
		public Operation Operation { get { return Operation.Add; } }
		public int Position { get { return 0; } }
		public double Price { get { return 0; } }
		public long Volume { get { return 0; } }
	}
	public class MarketDepth<T>
	{
		public MarketDepth(Instrument instrument) { }
		public event EventHandler<MarketDepthEventArgs> Update { add { } remove { } }
	}

	// What BarsRequest answers, and how slowly, set by BarsCheck.cs; without it, never.
	public static class StandInHistory
	{
		public static Func<BarsRequest, int> Delay; // milliseconds; less than 0: never
		public static Func<BarsRequest, int> Size = delegate (BarsRequest r) { return r.BarsBack; };
		public static ErrorCode Code = ErrorCode.NoError;
		public static int Asked;
	}
	public class Bars
	{
		private readonly DateTime last = new DateTime(2027, 1, 4, 12, 0, 0);
		private readonly int count, step;
		public Bars(int count, int step) { this.count = count; this.step = step; }
		public int Count { get { return count; } }
		public DateTime GetTime(int i) { return last.AddSeconds(-(double)step * (count - 1 - i)); }
		public double GetOpen(int i) { return 100; }
		public double GetHigh(int i) { return 102; }
		public double GetLow(int i) { return 99; }
		public double GetClose(int i) { return 101; }
		public long GetVolume(int i) { return 7; }
	}
	public class BarsUpdateEventArgs : EventArgs
	{
		public Bars BarsSeries { get { return null; } }
		public int MinIndex { get { return 0; } }
		public int MaxIndex { get { return 0; } }
	}
	public class BarsRequest : IDisposable
	{
		private volatile bool gone;
		public readonly int BarsBack;
		public BarsRequest(Instrument instrument, int barsBack) { BarsBack = barsBack; }
		public Bars Bars { get; private set; }
		public BarsPeriod BarsPeriod { get; set; }
		public TradingHours TradingHours { get; set; }
		public MergePolicy MergePolicy { get; set; }
		public event EventHandler<BarsUpdateEventArgs> Update { add { } remove { } }
		public void Request(Action<BarsRequest, ErrorCode, string> callback)
		{
			if (StandInHistory.Delay == null) return;
			Interlocked.Increment(ref StandInHistory.Asked);
			int wait = StandInHistory.Delay(this);
			if (wait < 0) return;
			ThreadPool.QueueUserWorkItem(delegate
			{
				Thread.Sleep(wait);
				if (gone) return;
				Bars = new Bars(StandInHistory.Size(this), BarsPeriod.Value * (BarsPeriod.BarsPeriodType == BarsPeriodType.Minute ? 60 : 1));
				callback(this, StandInHistory.Code, "");
			});
		}
		public void Dispose() { gone = true; }
	}
}

namespace NinjaTrader.Core
{
	public class GeneralOptions { public TimeZoneInfo TimeZoneInfo { get { return TimeZoneInfo.Local; } } }
	public static class Globals
	{
		public static string UserDataDir { get { return Environment.GetEnvironmentVariable("QT_STANDIN_DIR") ?? ""; } }
		public static DateTime MaxDate { get { return DateTime.MaxValue; } }
		public static GeneralOptions GeneralOptions { get { return null; } }
	}
}

namespace NinjaTrader.Code
{
	public static class Output { public static void Process(string message, NinjaTrader.NinjaScript.PrintTo to) { Console.WriteLine("  output: " + message); } }
}

namespace NinjaTrader.NinjaScript
{
	public enum PrintTo { OutputTab1, OutputTab2 }
	public enum State { SetDefaults, Configure, Active, DataLoaded, Historical, Transition, Realtime, Terminated, Finalized }
	public abstract class AddOnBase
	{
		public State State { get; private set; }
		public void SetState(State state) { State = state; OnStateChange(); } // (as NinjaTrader does, for LoaderCheck.cs)
		public string Name { get; set; }
		public string Description { get; set; }
		protected virtual void OnStateChange() { }
	}
	public class AtmStrategy
	{
		public static AtmStrategy StartAtmStrategy(string template, NinjaTrader.Cbi.Order entryOrder) { return null; }
	}
}
