//+------------------------------------------------------------------+
//| XAUUSD_FOMC_Grid.mq4                                             |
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
input int    InpMagic              = 770001;  // Magic number
input int    InpSlippagePoints     = 30;      // Slippage, points
input string InpComment            = "FOMC_GRID";

input double InpStopLossDistance   = 0.0;     // SL distance in price units, 0 = none
input double InpTakeProfitDistance = 0.0;     // TP distance in price units, 0 = none
input int    InpPendingExpiryHours = 0;       // Pending expiry, hours, 0 = no expiry
input double InpMaxSpreadPrice     = 0.0;     // Max spread in price units, 0 = ignore
input double InpMaxTotalVolume     = 0.0;     // Safety cap: current open+pending lots, 0 = ignore. Rolling positions accumulate!
input bool   InpDeleteOppositePending = false; // Delete opposite pending after first position opens
input double InpFirstProfitTargetMoney = 20.0; // FIRST opened position profit (account currency) -> close ALL + restart, 0 = off
input bool   InpAutoRestartAfterProfitClose = true; // Immediately place fresh 5+5 after profit-target close

string BTN_PLACE = "FOMC_GRID_PLACE";
string BTN_CLOSE = "FOMC_GRID_CLOSEALL";

//+------------------------------------------------------------------+
//| Helpers                                                          |
//+------------------------------------------------------------------+
int LotDigits(double step)
{
   int digits = 0;
   while(digits < 8 && MathAbs(step - NormalizeDouble(step, digits)) > 1e-9)
      digits++;
   return digits;
}

double NormalizeLot(double lot)
{
   double minLot = MarketInfo(_Symbol, MODE_MINLOT);
   double maxLot = MarketInfo(_Symbol, MODE_MAXLOT);
   double step   = MarketInfo(_Symbol, MODE_LOTSTEP);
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
string CounterKey(string side)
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

int CountPendingSide(int type)
{
   int count = 0;
   for(int i = OrdersTotal() - 1; i >= 0; i--)
   {
      if(!OrderSelect(i, SELECT_BY_POS, MODE_TRADES))
         continue;
      if(OrderSymbol() != _Symbol || OrderMagicNumber() != InpMagic)
         continue;
      if(OrderType() != type)
         continue;
      count++;
   }
   return count;
}

int CountPositionsSide(int type)
{
   int count = 0;
   for(int i = OrdersTotal() - 1; i >= 0; i--)
   {
      if(!OrderSelect(i, SELECT_BY_POS, MODE_TRADES))
         continue;
      if(OrderSymbol() != _Symbol || OrderMagicNumber() != InpMagic)
         continue;
      if(OrderType() != type)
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
      if(!OrderSelect(i, SELECT_BY_POS, MODE_TRADES))
         continue;
      if(OrderSymbol() != _Symbol || OrderMagicNumber() != InpMagic)
         continue;
      volume += OrderLots();
   }
   return volume;
}

// Highest remaining Buy Stop price, or lowest remaining Sell Stop price. 0 if none.
double FarthestPendingPrice(int type, bool isBuy)
{
   double best = isBuy ? 0.0 : DBL_MAX;
   bool found = false;
   for(int i = OrdersTotal() - 1; i >= 0; i--)
   {
      if(!OrderSelect(i, SELECT_BY_POS, MODE_TRADES))
         continue;
      if(OrderSymbol() != _Symbol || OrderMagicNumber() != InpMagic)
         continue;
      if(OrderType() != type)
         continue;
      double price = OrderOpenPrice();
      if(isBuy)
         best = MathMax(best, price);
      else
         best = MathMin(best, price);
      found = true;
   }
   return found ? best : 0.0;
}

int GetNextLevel(string side, int posType, int ordType)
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
                        (double)(CountPositionsSide(OP_BUY) + CountPendingSide(OP_BUYSTOP)));
   if(!GlobalVariableCheck(CounterKey("SELL")))
      GlobalVariableSet(CounterKey("SELL"),
                        (double)(CountPositionsSide(OP_SELL) + CountPendingSide(OP_SELLSTOP)));
}

bool IsOurSelectedOrder()
{
   if(OrderSymbol() != _Symbol)
      return false;
   if(OrderMagicNumber() != InpMagic)
      return false;
   return true;
}

bool IsPendingType(int type)
{
   return (type == OP_BUYSTOP || type == OP_SELLSTOP);
}

int CountOurPending()
{
   int count = 0;
   for(int i = OrdersTotal() - 1; i >= 0; i--)
   {
      if(!OrderSelect(i, SELECT_BY_POS, MODE_TRADES))
         continue;
      if(!IsOurSelectedOrder())
         continue;
      if(IsPendingType(OrderType()))
         count++;
   }
   return count;
}

int CountOurPositions()
{
   int count = 0;
   for(int i = OrdersTotal() - 1; i >= 0; i--)
   {
      if(!OrderSelect(i, SELECT_BY_POS, MODE_TRADES))
         continue;
      if(!IsOurSelectedOrder())
         continue;
      if(OrderType() == OP_BUY || OrderType() == OP_SELL)
         count++;
   }
   return count;
}

bool HasOurOrders()
{
   return (CountOurPending() + CountOurPositions() > 0);
}

bool HasPositionOfType(int type)
{
   for(int i = OrdersTotal() - 1; i >= 0; i--)
   {
      if(!OrderSelect(i, SELECT_BY_POS, MODE_TRADES))
         continue;
      if(!IsOurSelectedOrder())
         continue;
      if(OrderType() == type)
         return true;
   }
   return false;
}

double OurFloatingProfit()
{
   double profit = 0.0;
   for(int i = OrdersTotal() - 1; i >= 0; i--)
   {
      if(!OrderSelect(i, SELECT_BY_POS, MODE_TRADES))
         continue;
      if(!IsOurSelectedOrder())
         continue;
      if(OrderType() == OP_BUY || OrderType() == OP_SELL)
         profit += OrderProfit() + OrderSwap() + OrderCommission();
   }
   return profit;
}


bool GetFirstOpenedPositionProfit(double &profit)
{
   bool found = false;
   datetime bestTime = 0;
   int bestTicket = 0;
   double bestProfit = 0.0;
   for(int i = OrdersTotal() - 1; i >= 0; i--)
   {
      if(!OrderSelect(i, SELECT_BY_POS, MODE_TRADES))
         continue;
      if(!IsOurSelectedOrder())
         continue;
      if(OrderType() != OP_BUY && OrderType() != OP_SELL)
         continue;
      datetime openTime = OrderOpenTime();
      int ticket = OrderTicket();
      double p = OrderProfit() + OrderSwap() + OrderCommission();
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

void CreateButton(string name, string text, int yDistance)
{
   if(ObjectFind(name) < 0)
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
void CloseAllOrders(string reason)
{
   int closed = 0;
   int deleted = 0;

   for(int i = OrdersTotal() - 1; i >= 0; i--)
   {
      if(!OrderSelect(i, SELECT_BY_POS, MODE_TRADES))
         continue;
      if(!IsOurSelectedOrder())
         continue;

      int type = OrderType();
      int ticket = OrderTicket();
      double lots = OrderLots();

      if(type == OP_BUY || type == OP_SELL)
      {
         RefreshRates();
         double closePrice = (type == OP_BUY) ? Bid : Ask;
         ResetLastError();
         if(OrderClose(ticket, lots, closePrice, InpSlippagePoints, clrWhite))
            closed++;
         else
            Print("[FOMC Grid] OrderClose failed ticket ", ticket, " error ", GetLastError());
      }
      else if(IsPendingType(type))
      {
         ResetLastError();
         if(OrderDelete(ticket))
            deleted++;
         else
            Print("[FOMC Grid] OrderDelete failed ticket ", ticket, " error ", GetLastError());
      }
   }

   if(CountOurPending() + CountOurPositions() == 0)
      ResetCounters();

   Print("[FOMC Grid] CloseAll (", reason, "): positions closed = ", closed,
         ", pending deleted = ", deleted);
}

//+------------------------------------------------------------------+
//| Optionally delete the opposite pending side after a position     |
//| of one direction opens. Default OFF = like in the video.         |
//+------------------------------------------------------------------+
void ManageOppositePending()
{
   if(!InpDeleteOppositePending)
      return;

   bool hasBuy  = HasPositionOfType(OP_BUY);
   bool hasSell = HasPositionOfType(OP_SELL);
   if(hasBuy == hasSell)
      return;

   int opposite = hasBuy ? OP_SELLSTOP : OP_BUYSTOP;

   for(int i = OrdersTotal() - 1; i >= 0; i--)
   {
      if(!OrderSelect(i, SELECT_BY_POS, MODE_TRADES))
         continue;
      if(!IsOurSelectedOrder())
         continue;
      if(OrderType() != opposite)
         continue;
      int ticket = OrderTicket();
      if(OrderDelete(ticket))
         Print("[FOMC Grid] Deleted opposite pending ticket ", ticket);
   }
}

//+------------------------------------------------------------------+
//| Maintain one rolling side: keep InpLevelsPerSide pending orders. |
//| When one triggers, the next order appears one step beyond the    |
//| farthest remaining order, with the next lot in the ladder.       |
//+------------------------------------------------------------------+
bool MaintainSide(bool isBuy, bool force)
{
   int target = InpLevelsPerSide;
   int ordType = OP_SELLSTOP;
   int posType = OP_SELL;
   string sideName = "SELL";
   if(isBuy)
   {
      ordType = OP_BUYSTOP;
      posType = OP_BUY;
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
            Print("[FOMC Grid] BLOCKED by InpMaxTotalVolume: current ",
                  DoubleToString(CurrentOurVolume(), 2), " + next lot ",
                  DoubleToString(lot, 2), " > cap ",
                  DoubleToString(InpMaxTotalVolume, 2), " (", sideName, " rolling paused)");
            lastBlockPrint = TimeCurrent();
         }
         break;
      }

      RefreshRates();
      double ask = Ask;
      double bid = Bid;

      if(InpMaxSpreadPrice > 0.0 && (ask - bid) > InpMaxSpreadPrice)
      {
         if(TimeCurrent() - lastBlockPrint >= 60)
         {
            Print("[FOMC Grid] Spread ", DoubleToString(ask - bid, 3),
                  " wider than InpMaxSpreadPrice ",
                  DoubleToString(InpMaxSpreadPrice, 3), " (", sideName, " rolling paused)");
            lastBlockPrint = TimeCurrent();
         }
         break;
      }

      double farthest = FarthestPendingPrice(ordType, isBuy);
      double price = 0.0;

      if(isBuy)
      {
         price = (farthest > 0.0) ? NormalizeDouble(farthest + InpGridStep, Digits)
                                  : NormalizeDouble(ask + InpFirstOffset, Digits);
         if(price <= ask)
            price = NormalizeDouble(ask + InpFirstOffset, Digits);
         if(price <= ask)
            price = NormalizeDouble(ask + Point, Digits);
      }
      else
      {
         price = (farthest > 0.0) ? NormalizeDouble(farthest - InpGridStep, Digits)
                                  : NormalizeDouble(bid - InpFirstOffset, Digits);
         if(price >= bid)
            price = NormalizeDouble(bid - InpFirstOffset, Digits);
         if(price >= bid)
            price = NormalizeDouble(bid - Point, Digits);
      }

      double sl = 0.0;
      double tp = 0.0;
      if(InpStopLossDistance > 0.0)
         sl = NormalizeDouble(isBuy ? price - InpStopLossDistance : price + InpStopLossDistance, Digits);
      if(InpTakeProfitDistance > 0.0)
         tp = NormalizeDouble(isBuy ? price + InpTakeProfitDistance : price - InpTakeProfitDistance, Digits);

      ResetLastError();
      int ticket = -1;
      if(isBuy)
         ticket = OrderSend(_Symbol, OP_BUYSTOP, lot, price, InpSlippagePoints,
                            sl, tp, InpComment, InpMagic, expiry, clrBlue);
      else
         ticket = OrderSend(_Symbol, OP_SELLSTOP, lot, price, InpSlippagePoints,
                            sl, tp, InpComment, InpMagic, expiry, clrRed);

      if(ticket >= 0)
      {
         pending++;
         GlobalVariableSet(CounterKey(sideName), (double)(level + 1));
         Print("[FOMC Grid] Rolling ", sideName, " pending #", pending,
               ": level=", level, " lot=", DoubleToString(lot, 2),
               " price=", DoubleToString(price, Digits));
      }
      else
      {
         Print("[FOMC Grid] ", sideName, "Stop failed: level=", level,
               " lot=", DoubleToString(lot, 2), " price=",
               DoubleToString(price, Digits), " error ", GetLastError());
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
      Print("[FOMC Grid] BLOCKED by safety cap: initial ladder volume ",
            DoubleToString(totalVolume, 2), " lots > InpMaxTotalVolume ",
            DoubleToString(InpMaxTotalVolume, 2),
            ". Lower InpMaxLot / InpLevelsPerSide / InpStartingLot or raise the cap.");
      return false;
   }

   ResetCounters();
   bool okBuy = MaintainSide(true, true);
   bool okSell = MaintainSide(false, true);

   Print("[FOMC Grid] Grid placed: target ", InpLevelsPerSide,
         " pending per side (rolling). Initial ladder volume both sides = ",
         DoubleToString(totalVolume, 2), " lots, per side = ",
         DoubleToString(totalVolume / 2.0, 2), " lots. okBuy=", okBuy, " okSell=", okSell);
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

   string suffix = InpAutoRestartAfterProfitClose ? " and restarting" : "";
   Print("[FOMC Grid] FIRST opened position profit ", DoubleToString(profit, 2),
         " reached target ", DoubleToString(InpFirstProfitTargetMoney, 2),
         ". Closing ALL", suffix, ".");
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
   ObjectDelete(BTN_PLACE);
   ObjectDelete(BTN_CLOSE);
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
