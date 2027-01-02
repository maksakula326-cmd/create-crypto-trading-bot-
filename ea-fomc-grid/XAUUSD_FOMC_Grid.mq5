//+------------------------------------------------------------------+
//| XAUUSD_FOMC_Grid.mq5                                             |
//| FOMC news straddle grid, rolling version:                       |
//| always 5 Buy Stop + 5 Sell Stop pending. When one triggers, a   |
//| new one appears 1 step beyond the farthest remaining order,     |
//| with the next lot in the ladder: 0.01, 0.01, 0.02, 0.02 ...      |
//| Exit: profit of the FIRST opened position >= $20 -> close all    |
//| and auto-restart the fresh 5+5 grid from lot 0.01.                |
//| WARNING: this is a very aggressive martingale grid. Demo first.  |
//+------------------------------------------------------------------+
#property copyright "Pulse Bot"
#property link      ""
#property version   "1.02"
#property strict

#include <Trade/Trade.mqh>

input group "Grid from video (XAUUSD, step in price units)"
input bool   InpPlaceOnInit        = true;    // Place grid immediately on attach
input int    InpLevelsPerSide      = 5;       // Pending orders MAINTAINED per side (rolling: always 5)
input bool   InpRollingReplenish   = true;    // When one triggers, add a new one (count stays 5)
input int    InpMaxTriggeredPerSide = 0;      // Stop replenishing after this many positions per side, 0 = unlimited
input double InpGridStep           = 1.00;    // Step between orders, price units (video: 1.00)
input double InpFirstOffset        = 0.50;    // Distance from Ask/Bid to first stop order
input double InpStartingLot        = 0.01;    // First lot (video: 0.01)
input double InpLotMultiplier      = 2.0;     // Lot multiplier (video: x2)
input int    InpRepeatLotTimes     = 2;       // Same lot repeated this many times (video: 2)
input double InpMaxLot             = 5.12;    // Max lot per order (video: 5.12) - DANGEROUS
input long   InpMagic              = 770001;  // Magic number
input int    InpSlippagePoints     = 30;      // Slippage, points
input string InpComment            = "FOMC_GRID";

input group "Risk and exit (video had no visible SL/TP)"
input double InpStopLossDistance   = 0.0;     // SL distance in price units, 0 = none
input double InpTakeProfitDistance = 0.0;     // TP distance in price units, 0 = none
input int    InpPendingExpiryHours = 0;       // Pending expiry, hours, 0 = no expiry
input double InpMaxSpreadPrice     = 0.0;     // Max spread in price units, 0 = ignore
input double InpMaxTotalVolume     = 0.0;     // Safety cap: current open+pending lots, 0 = ignore. Rolling positions accumulate!
input bool   InpDeleteOppositePending = false; // Delete opposite pending after first position opens
input double InpFirstProfitTargetMoney = 20.0; // FIRST opened position profit (account currency) -> close ALL + restart, 0 = off
input bool   InpAutoRestartAfterProfitClose = true; // Immediately place fresh 5+5 after profit-target close

CTrade trade;

const string BTN_PLACE = "FOMC_GRID_PLACE";
const string BTN_CLOSE = "FOMC_GRID_CLOSEALL";

//+------------------------------------------------------------------+
//| Helpers                                                          |
//+------------------------------------------------------------------+
double GetSymbolDouble(ENUM_SYMBOL_INFO_DOUBLE prop)
{
   double value = 0.0;
   if(SymbolInfoDouble(_Symbol, prop, value))
      return value;
   return 0.0;
}

int LotDigits(double step)
{
   int digits = 0;
   while(digits < 8 && MathAbs(step - NormalizeDouble(step, digits)) > 1e-9)
      digits++;
   return digits;
}

double NormalizeLot(double lot)
{
   double minLot = GetSymbolDouble(SYMBOL_VOLUME_MIN);
   double maxLot = GetSymbolDouble(SYMBOL_VOLUME_MAX);
   double step   = GetSymbolDouble(SYMBOL_VOLUME_STEP);
   if(minLot <= 0.0) minLot = 0.01;
   if(maxLot <= 0.0) maxLot = minLot;
   if(step   <= 0.0) step   = minLot;

   lot = MathFloor(lot / step + 1e-9) * step;
   lot = NormalizeDouble(lot, LotDigits(step));
   if(lot < minLot) lot = minLot;
   if(lot > maxLot) lot = maxLot;
   return lot;
}

// Level 0 is the nearest order to the current price.
double LotForLevel(int level)
{
   int repeat = (InpRepeatLotTimes > 0) ? InpRepeatLotTimes : 1;
   int multStep = level / repeat;
   double lot = InpStartingLot * MathPow(InpLotMultiplier, multStep);
   if(lot > InpMaxLot)
      lot = InpMaxLot;
   return NormalizeLot(lot);
}

double LadderVolumeBothSides()
{
   double total = 0.0;
   for(int i = 0; i < InpLevelsPerSide; i++)
      total += LotForLevel(i);
   return total * 2.0;
}

//+------------------------------------------------------------------+
//| Rolling-grid helpers: counters per side are stored in terminal   |
//| global variables, so the ladder continues after a restart.       |
//+------------------------------------------------------------------+
string CounterKey(const string side)
{
   string key = "FOMC_GRID_" + side + "_" + IntegerToString(InpMagic) + "_" + _Symbol;
   StringReplace(key, ".", "_");
   StringReplace(key, "-", "_");
   StringReplace(key, " ", "_");
   StringReplace(key, "#", "_");
   StringReplace(key, "$", "_");
   StringReplace(key, "/", "_");
   return key;
}

void ResetCounters()
{
   GlobalVariableSet(CounterKey("BUY"), 0.0);
   GlobalVariableSet(CounterKey("SELL"), 0.0);
}

int CountPendingSide(const ENUM_ORDER_TYPE type)
{
   int count = 0;
   for(int i = OrdersTotal() - 1; i >= 0; i--)
   {
      ulong ticket = OrderGetTicket(i);
      if(ticket == 0)
         continue;
      if(OrderGetString(ORDER_SYMBOL) != _Symbol)
         continue;
      if(OrderGetInteger(ORDER_MAGIC) != InpMagic)
         continue;
      if((ENUM_ORDER_TYPE)OrderGetInteger(ORDER_TYPE) != type)
         continue;
      count++;
   }
   return count;
}

int CountPositionsSide(const ENUM_POSITION_TYPE type)
{
   int count = 0;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0)
         continue;
      if(PositionGetString(POSITION_SYMBOL) != _Symbol)
         continue;
      if(PositionGetInteger(POSITION_MAGIC) != InpMagic)
         continue;
      if((ENUM_POSITION_TYPE)PositionGetInteger(POSITION_TYPE) != type)
         continue;
      count++;
   }
   return count;
}

double CurrentOurVolume()
{
   double volume = 0.0;
   for(int i = OrdersTotal() - 1; i >= 0; i--)
   {
      ulong ticket = OrderGetTicket(i);
      if(ticket == 0)
         continue;
      if(OrderGetString(ORDER_SYMBOL) != _Symbol)
         continue;
      if(OrderGetInteger(ORDER_MAGIC) != InpMagic)
         continue;
      volume += OrderGetDouble(ORDER_VOLUME_CURRENT);
   }
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0)
         continue;
      if(PositionGetString(POSITION_SYMBOL) != _Symbol)
         continue;
      if(PositionGetInteger(POSITION_MAGIC) != InpMagic)
         continue;
      volume += PositionGetDouble(POSITION_VOLUME);
   }
   return volume;
}

// Highest remaining Buy Stop price, or lowest remaining Sell Stop price. 0 if none.
double FarthestPendingPrice(const ENUM_ORDER_TYPE type, const bool isBuy)
{
   double best = isBuy ? 0.0 : DBL_MAX;
   bool found = false;
   for(int i = OrdersTotal() - 1; i >= 0; i--)
   {
      ulong ticket = OrderGetTicket(i);
      if(ticket == 0)
         continue;
      if(OrderGetString(ORDER_SYMBOL) != _Symbol)
         continue;
      if(OrderGetInteger(ORDER_MAGIC) != InpMagic)
         continue;
      if((ENUM_ORDER_TYPE)OrderGetInteger(ORDER_TYPE) != type)
         continue;
      double price = OrderGetDouble(ORDER_PRICE_OPEN);
      if(isBuy)
         best = MathMax(best, price);
      else
         best = MathMin(best, price);
      found = true;
   }
   return found ? best : 0.0;
}

int GetNextLevel(const string side, const ENUM_POSITION_TYPE posType, const ENUM_ORDER_TYPE ordType)
{
   string key = CounterKey(side);
   if(GlobalVariableCheck(key))
      return (int)MathRound(GlobalVariableGet(key));
   int next = CountPositionsSide(posType) + CountPendingSide(ordType);
   GlobalVariableSet(key, (double)next);
   return next;
}

void InitializeCountersIfNeeded()
{
   if(!GlobalVariableCheck(CounterKey("BUY")))
      GlobalVariableSet(CounterKey("BUY"),
                        (double)(CountPositionsSide(POSITION_TYPE_BUY) + CountPendingSide(ORDER_TYPE_BUY_STOP)));
   if(!GlobalVariableCheck(CounterKey("SELL")))
      GlobalVariableSet(CounterKey("SELL"),
                        (double)(CountPositionsSide(POSITION_TYPE_SELL) + CountPendingSide(ORDER_TYPE_SELL_STOP)));
}

bool IsOurOrder()
{
   if(OrderGetString(ORDER_SYMBOL) != _Symbol)
      return false;
   if(OrderGetInteger(ORDER_MAGIC) != InpMagic)
      return false;
   return true;
}

bool IsOurPosition()
{
   if(PositionGetString(POSITION_SYMBOL) != _Symbol)
      return false;
   if(PositionGetInteger(POSITION_MAGIC) != InpMagic)
      return false;
   return true;
}

int CountOurPending()
{
   int count = 0;
   for(int i = OrdersTotal() - 1; i >= 0; i--)
   {
      ulong ticket = OrderGetTicket(i);
      if(ticket == 0)
         continue;
      if(IsOurOrder())
         count++;
   }
   return count;
}

int CountOurPositions()
{
   int count = 0;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0)
         continue;
      if(IsOurPosition())
         count++;
   }
   return count;
}

bool HasOurOrders()
{
   return (CountOurPending() + CountOurPositions() > 0);
}

bool HasPositionOfType(ENUM_POSITION_TYPE type)
{
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0)
         continue;
      if(!IsOurPosition())
         continue;
      if((ENUM_POSITION_TYPE)PositionGetInteger(POSITION_TYPE) == type)
         return true;
   }
   return false;
}

double OurFloatingProfit()
{
   double profit = 0.0;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0)
         continue;
      if(!IsOurPosition())
         continue;
      profit += PositionGetDouble(POSITION_PROFIT) + PositionGetDouble(POSITION_SWAP);
   }
   return profit;
}


bool GetFirstOpenedPositionProfit(double &profit)
{
   bool found = false;
   long bestTime = 0;
   ulong bestTicket = 0;
   double bestProfit = 0.0;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0)
         continue;
      if(!IsOurPosition())
         continue;
      long openTime = PositionGetInteger(POSITION_TIME);
      double p = PositionGetDouble(POSITION_PROFIT) + PositionGetDouble(POSITION_SWAP);
      if(!found || openTime < bestTime || (openTime == bestTime && ticket < bestTicket))
      {
         found = true;
         bestTime = openTime;
         bestTicket = ticket;
         bestProfit = p;
      }
   }
   profit = bestProfit;
   return found;
}

void CreateButton(const string name, const string text, const int yDistance)
{
   if(ObjectFind(0, name) < 0)
   {
      if(!ObjectCreate(0, name, OBJ_BUTTON, 0, 0, 0))
         return;
   }
   ObjectSetInteger(0, name, OBJPROP_CORNER, CORNER_RIGHT_UPPER);
   ObjectSetInteger(0, name, OBJPROP_XDISTANCE, 15);
   ObjectSetInteger(0, name, OBJPROP_YDISTANCE, yDistance);
   ObjectSetInteger(0, name, OBJPROP_XSIZE, 185);
   ObjectSetInteger(0, name, OBJPROP_YSIZE, 28);
   ObjectSetInteger(0, name, OBJPROP_FONTSIZE, 9);
   ObjectSetInteger(0, name, OBJPROP_COLOR, clrWhite);
   ObjectSetInteger(0, name, OBJPROP_BGCOLOR, clrDarkBlue);
   ObjectSetInteger(0, name, OBJPROP_BORDER_COLOR, clrWhite);
   ObjectSetInteger(0, name, OBJPROP_STATE, false);
   ObjectSetString(0, name, OBJPROP_TEXT, text);
}

//+------------------------------------------------------------------+
//| Close all our positions and delete our pending orders            |
//+------------------------------------------------------------------+
void CloseAllOrders(const string reason)
{
   int closed = 0;
   int deleted = 0;

   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0)
         continue;
      if(!IsOurPosition())
         continue;
      if(trade.PositionClose(ticket))
         closed++;
      else
         PrintFormat("[FOMC Grid] PositionClose failed ticket %llu: %d %s",
                     ticket, trade.ResultRetcode(), trade.ResultRetcodeDescription());
   }

   for(int i = OrdersTotal() - 1; i >= 0; i--)
   {
      ulong ticket = OrderGetTicket(i);
      if(ticket == 0)
         continue;
      if(!IsOurOrder())
         continue;
      if(trade.OrderDelete(ticket))
         deleted++;
      else
         PrintFormat("[FOMC Grid] OrderDelete failed ticket %llu: %d %s",
                     ticket, trade.ResultRetcode(), trade.ResultRetcodeDescription());
   }

   if(CountOurPending() + CountOurPositions() == 0)
      ResetCounters();

   PrintFormat("[FOMC Grid] CloseAll (%s): positions closed = %d, pending deleted = %d",
               reason, closed, deleted);
}

//+------------------------------------------------------------------+
//| Optionally delete the opposite pending side after a position     |
//| of one direction opens. Default OFF = like in the video.         |
//+------------------------------------------------------------------+
void ManageOppositePending()
{
   if(!InpDeleteOppositePending)
      return;

   bool hasBuy  = HasPositionOfType(POSITION_TYPE_BUY);
   bool hasSell = HasPositionOfType(POSITION_TYPE_SELL);
   if(hasBuy == hasSell)
      return;

   ENUM_ORDER_TYPE opposite = hasBuy ? ORDER_TYPE_SELL_STOP : ORDER_TYPE_BUY_STOP;

   for(int i = OrdersTotal() - 1; i >= 0; i--)
   {
      ulong ticket = OrderGetTicket(i);
      if(ticket == 0)
         continue;
      if(!IsOurOrder())
         continue;
      if((ENUM_ORDER_TYPE)OrderGetInteger(ORDER_TYPE) != opposite)
         continue;
      if(trade.OrderDelete(ticket))
         PrintFormat("[FOMC Grid] Deleted opposite pending ticket %llu", ticket);
   }
}

//+------------------------------------------------------------------+
//| Maintain one rolling side: keep InpLevelsPerSide pending orders. |
//| When one triggers, the next order appears one step beyond the    |
//| farthest remaining order, with the next lot in the ladder.       |
//+------------------------------------------------------------------+
bool MaintainSide(const bool isBuy, const bool force)
{
   int target = InpLevelsPerSide;
   ENUM_ORDER_TYPE ordType = ORDER_TYPE_SELL_STOP;
   ENUM_POSITION_TYPE posType = POSITION_TYPE_SELL;
   string sideName = "SELL";
   if(isBuy)
   {
      ordType = ORDER_TYPE_BUY_STOP;
      posType = POSITION_TYPE_BUY;
      sideName = "BUY";
   }

   int pending = CountPendingSide(ordType);
   int positions = CountPositionsSide(posType);

   if(!force && pending == 0 && positions == 0)
      return true; // inactive side: do not resurrect it after CLOSE ALL
   if(!force && !InpRollingReplenish)
      return true;
   if(InpMaxTriggeredPerSide > 0 && positions >= InpMaxTriggeredPerSide)
      return true;

   trade.SetExpertMagicNumber(InpMagic);
   trade.SetDeviationInPoints(InpSlippagePoints);
   trade.SetTypeFillingBySymbol(_Symbol);

   datetime expiry = 0;
   if(InpPendingExpiryHours > 0)
      expiry = TimeCurrent() + InpPendingExpiryHours * 3600;

   static datetime lastBlockPrint = 0;
   int attempts = 0;

   while(pending < target && attempts < target + 5)
   {
      attempts++;

      int level = GetNextLevel(sideName, posType, ordType);
      double lot = LotForLevel(level);

      if(InpMaxTotalVolume > 0.0 && CurrentOurVolume() + lot > InpMaxTotalVolume + 1e-9)
      {
         if(TimeCurrent() - lastBlockPrint >= 60)
         {
            PrintFormat("[FOMC Grid] BLOCKED by InpMaxTotalVolume: current %.2f + next lot %.2f > cap %.2f (%s rolling paused)",
                        CurrentOurVolume(), lot, InpMaxTotalVolume, sideName);
            lastBlockPrint = TimeCurrent();
         }
         break;
      }

      MqlTick tick;
      if(!SymbolInfoTick(_Symbol, tick))
         break;

      if(InpMaxSpreadPrice > 0.0 && (tick.ask - tick.bid) > InpMaxSpreadPrice)
      {
         if(TimeCurrent() - lastBlockPrint >= 60)
         {
            PrintFormat("[FOMC Grid] Spread %.3f wider than InpMaxSpreadPrice %.3f (%s rolling paused)",
                        tick.ask - tick.bid, InpMaxSpreadPrice, sideName);
            lastBlockPrint = TimeCurrent();
         }
         break;
      }

      double farthest = FarthestPendingPrice(ordType, isBuy);
      double price = 0.0;

      if(isBuy)
      {
         price = (farthest > 0.0) ? NormalizeDouble(farthest + InpGridStep, _Digits)
                                  : NormalizeDouble(tick.ask + InpFirstOffset, _Digits);
         if(price <= tick.ask)
            price = NormalizeDouble(tick.ask + InpFirstOffset, _Digits);
         if(price <= tick.ask)
            price = NormalizeDouble(tick.ask + _Point, _Digits);
      }
      else
      {
         price = (farthest > 0.0) ? NormalizeDouble(farthest - InpGridStep, _Digits)
                                  : NormalizeDouble(tick.bid - InpFirstOffset, _Digits);
         if(price >= tick.bid)
            price = NormalizeDouble(tick.bid - InpFirstOffset, _Digits);
         if(price >= tick.bid)
            price = NormalizeDouble(tick.bid - _Point, _Digits);
      }

      double sl = 0.0;
      double tp = 0.0;
      if(InpStopLossDistance > 0.0)
         sl = NormalizeDouble(isBuy ? price - InpStopLossDistance : price + InpStopLossDistance, _Digits);
      if(InpTakeProfitDistance > 0.0)
         tp = NormalizeDouble(isBuy ? price + InpTakeProfitDistance : price - InpTakeProfitDistance, _Digits);

      bool ok = false;
      if(isBuy)
         ok = trade.BuyStop(lot, price, _Symbol, sl, tp, expiry, InpComment);
      else
         ok = trade.SellStop(lot, price, _Symbol, sl, tp, expiry, InpComment);

      if(ok)
      {
         pending++;
         GlobalVariableSet(CounterKey(sideName), (double)(level + 1));
         PrintFormat("[FOMC Grid] Rolling %s pending #%d: level=%d lot=%.2f price=%.3f",
                     sideName, pending, level, lot, price);
      }
      else
      {
         PrintFormat("[FOMC Grid] %sStop failed: level=%d lot=%.2f price=%.3f retcode=%d %s",
                     sideName, level, lot, price, trade.ResultRetcode(), trade.ResultRetcodeDescription());
         break;
      }
   }
   return (pending >= target);
}

void MaintainActiveGrid()
{
   if(!InpRollingReplenish)
      return;
   MaintainSide(true, false);
   MaintainSide(false, false);
}

//+------------------------------------------------------------------+
//| Place (or re-place after CLOSE ALL) the rolling grid             |
//+------------------------------------------------------------------+
bool PlaceGrid()
{
   if(HasOurOrders())
   {
      InitializeCountersIfNeeded();
      MaintainActiveGrid();
      Print("[FOMC Grid] Orders already exist for this magic. Rolling grid maintained, not placed again.");
      return false;
   }

   double totalVolume = LadderVolumeBothSides();
   if(InpMaxTotalVolume > 0.0 && totalVolume > InpMaxTotalVolume + 1e-9)
   {
      PrintFormat("[FOMC Grid] BLOCKED by safety cap: initial ladder volume %.2f lots > InpMaxTotalVolume %.2f. "
                  "Lower InpMaxLot / InpLevelsPerSide / InpStartingLot or raise the cap.",
                  totalVolume, InpMaxTotalVolume);
      return false;
   }

   ResetCounters();
   bool okBuy = MaintainSide(true, true);
   bool okSell = MaintainSide(false, true);

   PrintFormat("[FOMC Grid] Grid placed: target %d pending per side (rolling). Initial ladder volume both sides = %.2f lots, per side = %.2f lots. okBuy=%s okSell=%s",
               InpLevelsPerSide, totalVolume, totalVolume / 2.0,
               okBuy ? "true" : "false", okSell ? "true" : "false");
   return (okBuy && okSell);
}



//+------------------------------------------------------------------+
//| Exit rule: FIRST opened position reaches the profit target ->    |
//| close everything and immediately restart a fresh grid.           |
//+------------------------------------------------------------------+
bool CheckFirstProfitTargetAndRestart()
{
   if(InpFirstProfitTargetMoney <= 0.0)
      return false;

   double profit = 0.0;
   if(!GetFirstOpenedPositionProfit(profit))
      return false;
   if(profit < InpFirstProfitTargetMoney)
      return false;

   PrintFormat("[FOMC Grid] FIRST opened position profit %.2f reached target %.2f. Closing ALL%s.",
               profit, InpFirstProfitTargetMoney,
               InpAutoRestartAfterProfitClose ? " and restarting" : "");
   CloseAllOrders("first position profit target");

   if(InpAutoRestartAfterProfitClose)
   {
      if(!HasOurOrders())
         PlaceGrid();
      else
         Print("[FOMC Grid] Auto-restart skipped: some orders still remain after close attempt.");
   }
   return true;
}

//+------------------------------------------------------------------+
//| Expert initialization                                            |
//+------------------------------------------------------------------+
int OnInit()
{
   if(InpLevelsPerSide <= 0 || InpLevelsPerSide > 100)
   {
      Print("[FOMC Grid] InpLevelsPerSide must be 1..100");
      return INIT_PARAMETERS_INCORRECT;
   }
   if(InpGridStep <= 0.0 || InpStartingLot <= 0.0 || InpMaxLot <= 0.0)
   {
      Print("[FOMC Grid] InpGridStep, InpStartingLot and InpMaxLot must be > 0");
      return INIT_PARAMETERS_INCORRECT;
   }
   if(InpLotMultiplier < 1.0 || InpRepeatLotTimes <= 0 || InpFirstOffset < 0.0)
   {
      Print("[FOMC Grid] Wrong InpLotMultiplier / InpRepeatLotTimes / InpFirstOffset");
      return INIT_PARAMETERS_INCORRECT;
   }

   trade.SetExpertMagicNumber(InpMagic);
   trade.SetDeviationInPoints(InpSlippagePoints);
   trade.SetTypeFillingBySymbol(_Symbol);

   CreateButton(BTN_PLACE, "PLACE FOMC GRID", 30);
   CreateButton(BTN_CLOSE, "CLOSE ALL", 68);

   Print("[FOMC Grid] Loaded on ", _Symbol, ". Rolling pending per side: ",
         InpLevelsPerSide, " orders maintained, step ", DoubleToString(InpGridStep, 2),
         ", max lot ", DoubleToString(InpMaxLot, 2),
         ". Initial ladder volume both sides = ", DoubleToString(LadderVolumeBothSides(), 2), " lots.");

   if(InpPlaceOnInit)
      PlaceGrid();

   return INIT_SUCCEEDED;
}

void OnDeinit(const int reason)
{
   ObjectDelete(0, BTN_PLACE);
   ObjectDelete(0, BTN_CLOSE);
}

//+------------------------------------------------------------------+
//| Expert tick function                                             |
//+------------------------------------------------------------------+
void OnTick()
{
   if(CheckFirstProfitTargetAndRestart())
      return;

   ManageOppositePending();
   MaintainActiveGrid();
}

//+------------------------------------------------------------------+
//| Chart buttons                                                    |
//+------------------------------------------------------------------+
void OnChartEvent(const int id, const long &lparam, const double &dparam, const string &sparam)
{
   if(id != CHARTEVENT_OBJECT_CLICK)
      return;

   if(sparam == BTN_PLACE)
   {
      PlaceGrid();
      ObjectSetInteger(0, BTN_PLACE, OBJPROP_STATE, false);
   }
   else if(sparam == BTN_CLOSE)
   {
      CloseAllOrders("button");
      ObjectSetInteger(0, BTN_CLOSE, OBJPROP_STATE, false);
   }
}
//+------------------------------------------------------------------+
