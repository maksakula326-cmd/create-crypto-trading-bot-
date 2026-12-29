//+------------------------------------------------------------------+
//|                                                 GoldTrailBot.mq5 |
//|     Золото (XAUUSD), график M1: вход на импульсе + трейлинг-стоп |
//+------------------------------------------------------------------+
#property copyright   "GoldTrailBot"
#property version     "1.80"
#property description "Советник для золота (XAUUSD), график M1."
#property description "Входит на импульсе и подтягивает стоп-лосс вслед за ценой."
#property description "Сначала проверьте на демо-счёте: прибыль не гарантирована."

enum ENUM_BOT_MODE
  {
   BOT_CALM,     // Осторожный: по тренду, широкий стоп
   BOT_VIDEO1,   // Как видео 1: SMA(100), трейлинг $1
   BOT_VIDEO2,   // Как видео 2: BUY STOP и SELL STOP в $0.30
   BOT_ENGULF,   // Поглощение + тренд SMA(10)
   BOT_PULSE,    // По кадрам PulsePips (только демо и тестер)
   BOT_REVERSE   // Встречный ордер и переворот (только демо и тестер)
  };

input group "Основное"
input ENUM_BOT_MODE InpMode        = BOT_CALM;  // Режим работы
input double        InpLot         = 0.01;      // Лот
input double        InpRiskPercent = 0.0;       // Риск на сделку, % от баланса (0 = постоянный лот)

input group "Защита счёта"
input double        InpDayLoss     = 5.0;       // Стоп до завтра при убытке за день, % (0 = выключен)
input double        InpMaxSpread   = 0.0;       // Не входить при спреде больше, $ (0 = по режиму)
input int           InpHourFrom    = 1;         // Торговать с этого часа (время сервера)
input int           InpHourTo      = 23;        // Торговать до этого часа (время сервера)
input int           InpFridayHour  = 22;        // В пятницу закрыть всё в этот час (0 = не закрывать)

input group "Дистанции в $ цены золота (0 = по режиму)"
input double        InpEntry       = 0.0;       // Стоп-ордер: расстояние от цены
input double        InpStopLoss    = 0.0;       // Стоп-лосс
input double        InpTrailStart  = 0.0;       // Трейлинг: включать при прибыли
input double        InpTrail       = 0.0;       // Трейлинг: расстояние от цены
input int           InpMAPeriod    = 0;         // Период красной линии (SMA по свечам M1)

input group "Прочее"
input long          InpMagic       = 26122201;  // Метка сделок бота (magic)
input bool          InpDarkChart   = true;      // Тёмный график, как в видео

#define PANEL "GoldTrailBot_"
const double CALM_CANDLES = 12.0;      // «Осторожный»: дистанция = столько средних минутных свечей
const int    DAY_BARS     = 1440;      // средняя свеча считается за сутки
const double AT_ONCE      = -1.0e9;    // трейлинг включён сразу после входа

//--- настройки выбранного режима
struct BotSetup
  {
   string            name;             // название на панели
   bool              stopOrders;       // вход стоп-ордерами (иначе по рынку на новой свече)
   bool              byTrend;          // торговать только в сторону тренда
   bool              reverse;          // при открытой сделке держать встречный стоп-ордер
   int               maPeriod;         // период SMA
   double            maxSpread;        // максимальный спред для входа, $
   double            entry;            // расстояние стоп-ордера, $
   double            stop;             // стоп-лосс, $
   double            trailStart;       // прибыль для включения трейлинга, $
   double            trail;            // расстояние трейлинга, $
  };

//--- открытая сделка или отложенный ордер бота
struct TradeInfo
  {
   ulong             ticket;           // 0 = нет
   int               dir;              // +1 покупка, -1 продажа
   double            price;            // цена открытия или срабатывания
   double            sl;               // стоп-лосс
   double            tp;               // тейк-профит (бот не ставит, но поставленный вручную бережёт)
   double            lot;              // объём
   double            profit;           // текущий результат со свопом
   long              opened;           // время открытия, мс
  };

BotSetup  g_set;
TradeInfo g_pos;                       // текущая сделка
TradeInfo g_old;                       // прежняя сделка, которую сменил переворот
TradeInfo g_stops[2];                  // [0] BUY STOP, [1] SELL STOP
TradeInfo g_extra;                     // повторный стоп-ордер, его надо удалить
datetime  g_seenAt[2];                 // когда стоп-ордер последний раз был на месте
datetime  g_pulseMoveAt[2];            // не менять ордера чаще раза в секунду
MqlTick   g_tick;                      // последняя цена
int       g_ma=INVALID_HANDLE;         // красная линия
int       g_atr=INVALID_HANDLE;        // средняя минутная свеча за сутки
int       g_trend=0;                   // +1 вверх, -1 вниз
bool      g_ready=false;               // история загружена, тренд и дистанции посчитаны
bool      g_hedging=false;             // счёт разрешает встречные сделки
bool      g_ui=true;                   // рисовать панель (в быстром тесте не нужна)
double    g_tickSize=0.01;             // шаг цены
datetime  g_marketNext=0;              // пауза после рыночного запроса до появления позиции
datetime  g_bar=0;                     // текущая минутная свеча
string    g_status="";                 // почему бот сейчас не входит (пусто = работает)

string    g_error="";                  // причина паузы для панели
datetime  g_noEntryUntil=0;            // пауза только для входов (не хватает денег)
datetime  g_pauseUntil=0;              // пауза для всех запросов (связь, перегрузка)
int       g_fails=0;                   // отказов брокера подряд
double    g_learnedGap=0.0;            // минимальный отступ, который брокер не указал в настройках
string    g_logText="";                // последняя запись в журнал, чтобы не повторяться
datetime  g_logTime=0;
ENUM_ORDER_TYPE_FILLING g_stopFilling=ORDER_FILLING_RETURN;

datetime  g_day=0;                     // текущий день сервера
double    g_dayProfit=0.0;             // закрытый результат бота за день
int       g_dayTrades=0;               // закрытых сделок за день
bool      g_dayStop=false;             // дневной лимит убытка сработал
bool      g_dayDirty=true;             // появились новые сделки, надо пересчитать
datetime  g_dayChecked=0;
ulong     g_lastDeal=0;                // последняя учтённая сделка истории
long      g_ids[];                     // позиции, которые открыл бот

string    g_maName="";                 // имя линии, добавленной на график
ENUM_CHART_PROPERTY_INTEGER g_lookId[];   // изменённые цвета графика
long      g_lookOld[];                 // и какими они были

//+------------------------------------------------------------------+
//| Запуск                                                           |
//+------------------------------------------------------------------+
int OnInit()
  {
   if((InpMode==BOT_PULSE || InpMode==BOT_REVERSE) && MQLInfoInteger(MQL_TESTER)==0 &&
      AccountInfoInteger(ACCOUNT_TRADE_MODE)!=ACCOUNT_TRADE_MODE_DEMO)
     {
      Alert("Этот режим: только демо-счёт или тестер. Реальная торговля заблокирована.");
      return(INIT_FAILED);
     }
   if(InpLot<=0.0 || InpRiskPercent<0.0 || InpRiskPercent>100.0 || InpDayLoss<0.0 ||
      InpHourFrom<0 || InpHourFrom>24 || InpHourTo<0 || InpHourTo>24 || InpFridayHour<0 || InpFridayHour>23 ||
      InpEntry<0.0 || InpStopLoss<0.0 || InpTrailStart<0.0 || InpTrail<0.0 || InpMAPeriod<0 || InpMaxSpread<0.0)
     {
      Alert("GoldTrailBot: проверьте настройки - лот, проценты, часы и дистанции заданы неверно.");
      return(INIT_PARAMETERS_INCORRECT);
     }

//--- при смене символа или настроек терминал не сбрасывает переменные сам
   g_bar=0;
   g_marketNext=0;
   g_trend=0;
   g_ready=false;
   g_day=0;
   g_noEntryUntil=0;
   g_pauseUntil=0;
   g_fails=0;
   g_learnedGap=0.0;
   g_stopFilling=ORDER_FILLING_RETURN;
   g_seenAt[0]=0;
   g_seenAt[1]=0;
   g_pulseMoveAt[0]=0;
   g_pulseMoveAt[1]=0;
   g_logTime=0;
   g_status="жду цену от брокера";

   ApplyMode();
   g_tickSize=SymbolInfoDouble(_Symbol,SYMBOL_TRADE_TICK_SIZE);
   if(g_tickSize<=0.0)
      g_tickSize=_Point;
   g_hedging=(AccountInfoInteger(ACCOUNT_MARGIN_MODE)==ACCOUNT_MARGIN_MODE_RETAIL_HEDGING);
   g_ui=(MQLInfoInteger(MQL_TESTER)==0 || MQLInfoInteger(MQL_VISUAL_MODE)!=0);
   if(InpMode==BOT_REVERSE && !g_hedging)
     {
      Alert("Режим переворота требует счёт Hedge.");
      return(INIT_FAILED);
     }

   g_ma=iMA(_Symbol,PERIOD_M1,g_set.maPeriod,0,MODE_SMA,PRICE_CLOSE);
   g_atr=iATR(_Symbol,PERIOD_M1,DAY_BARS);
   if(g_ma==INVALID_HANDLE || g_atr==INVALID_HANDLE)
     {
      Print("GoldTrailBot: не удалось создать индикаторы, ошибка ",GetLastError());
      return(INIT_FAILED);
     }

   if(MQLInfoInteger(MQL_TESTER)==0)
     {
      string symbol=_Symbol;
      StringToUpper(symbol);
      if(StringFind(symbol,"XAU")<0 && StringFind(symbol,"GOLD")<0)
         Alert("GoldTrailBot настроен под золото (XAUUSD), а график - ",_Symbol,". Дистанции в долларах здесь не подойдут.");
      if((InpMode==BOT_VIDEO1 || InpMode==BOT_VIDEO2) && AccountInfoInteger(ACCOUNT_TRADE_MODE)==ACCOUNT_TRADE_MODE_REAL)
         Alert("GoldTrailBot: режим «",g_set.name,"» на реальном счёте. В проверке на истории он терял деньги на спреде и комиссии.");
      if(InpMode==BOT_ENGULF && AccountInfoInteger(ACCOUNT_TRADE_MODE)==ACCOUNT_TRADE_MODE_REAL)
         Alert("GoldTrailBot: новый режим поглощения не проверен. Сначала используйте тестер и демо-счёт.");
      PrepareChart();
     }
   EventSetTimer(1);
   return(INIT_SUCCEEDED);
  }

//+------------------------------------------------------------------+
//| Остановка                                                        |
//+------------------------------------------------------------------+
void OnDeinit(const int reason)
  {
   EventKillTimer();
   if(MQLInfoInteger(MQL_TESTER)==0)
     {
      //--- без присмотра стоп-ордера не оставляем; открытую сделку держит её стоп-лосс
      if(Blocked()=="" && ((InpMode!=BOT_PULSE && InpMode!=BOT_REVERSE) || AccountInfoInteger(ACCOUNT_TRADE_MODE)==ACCOUNT_TRADE_MODE_DEMO))
        {
         g_pauseUntil=0;
         FindTrades();
         DeleteStop(g_extra);
         DeleteStops();
        }
      RestoreChart();
     }
   ObjectsDeleteAll(0,PANEL);
   if(g_ma!=INVALID_HANDLE)
      IndicatorRelease(g_ma);
   if(g_atr!=INVALID_HANDLE)
      IndicatorRelease(g_atr);
  }

//+------------------------------------------------------------------+
//| Новая цена                                                       |
//+------------------------------------------------------------------+
void OnTick()
  {
   if((InpMode==BOT_PULSE || InpMode==BOT_REVERSE) && MQLInfoInteger(MQL_TESTER)==0 &&
      AccountInfoInteger(ACCOUNT_TRADE_MODE)!=ACCOUNT_TRADE_MODE_DEMO)
      return;
   if(!SymbolInfoTick(_Symbol,g_tick) || g_tick.bid<=0.0 || g_tick.ask<=0.0)
      return;
   const bool newBar=IsNewBar();
   if(newBar || !g_ready)
      g_ready=(UpdateTrend() && UpdateDistances());

   g_status=Blocked();
   if(g_status!="")
      return;
   FindTrades();
   UpdateDay();
   if(g_old.ticket!=0)
      ClosePosition(g_old);
   DeleteStop(g_extra);
   // При открытии позиции стараемся сразу убрать оба отложенных ордера.
   if(InpMode==BOT_PULSE && (g_pos.ticket!=0 || g_old.ticket!=0))
      DeleteStops();

//--- дневной лимит или выходные: закрываем всё
   g_status=TimeToStop();
   if(g_status!="")
     {
      if(g_pos.ticket!=0)
         ClosePosition(g_pos);
      DeleteStops();
      return;
     }
   TrailPosition();
   // Переворот ещё не завершён: пока старая позиция видна, не ставим новых ордеров.
   if(InpMode==BOT_REVERSE && g_old.ticket!=0)
     {
      DeleteStops();
      g_status="жду закрытия прежней позиции";
      return;
     }

//--- перерыв: сделку ведём, новых не открываем
   g_status=TimeToRest();
   if(g_status!="")
     {
      DeleteStops();
      return;
     }
   if(g_tick.time<g_noEntryUntil || g_tick.time<g_pauseUntil)
     {
      g_status=g_error;
      return;
     }
   if(InpMode==BOT_REVERSE)
      ManageReverseOrders();
   else if(InpMode==BOT_PULSE)
      ManagePulseOrders();
   else if(g_set.stopOrders)
      ManageStopOrders();
   else if(InpMode==BOT_CALM || InpMode==BOT_ENGULF)
     {
      // Старые ордера предыдущей версии сначала удаляем и ждём их исчезновения.
      if(g_extra.ticket!=0 || g_stops[0].ticket!=0 || g_stops[1].ticket!=0)
        {
         DeleteStops();
         return;
        }
      if((InpMode==BOT_CALM || newBar) && g_tick.time>=g_marketNext)
         EnterOnCandle();
     }
   else if(newBar)
      EnterOnCandle();
  }

//+------------------------------------------------------------------+
//| Раз в секунду обновляем панель                                   |
//+------------------------------------------------------------------+
void OnTimer()
  {
   if(!g_ui)
      return;
   const string why=Blocked();
   if(why!="")
      g_status=why;
   FindTrades();
   ShowPanel();
  }

//+------------------------------------------------------------------+
//| Появилась новая сделка - пересчитать результат дня               |
//+------------------------------------------------------------------+
void OnTradeTransaction(const MqlTradeTransaction &trans,const MqlTradeRequest &request,const MqlTradeResult &result)
  {
   if(trans.type==TRADE_TRANSACTION_DEAL_ADD)
      g_dayDirty=true;
  }

//+------------------------------------------------------------------+
//| Настройки режимов. Числа режимов «видео» сняты с кадров роликов  |
//+------------------------------------------------------------------+
void ApplyMode()
  {
   if(InpMode==BOT_VIDEO1)
     {
      g_set.name="Видео 1";
      g_set.stopOrders=false;
      g_set.byTrend=true;
      g_set.reverse=false;
      g_set.maPeriod=100;
      g_set.maxSpread=0.30;
      SetDistances(0.0,4.0,1.0,1.0);
     }
   else
      if(InpMode==BOT_VIDEO2)
        {
         g_set.name="Видео 2";
         g_set.stopOrders=true;
         g_set.byTrend=false;
         g_set.reverse=true;
         g_set.maPeriod=100;
         g_set.maxSpread=0.20;
         SetDistances(0.30,0.30,AT_ONCE,0.30);
        }
      else if(InpMode==BOT_REVERSE)
        {
         g_set.name="Встречный ордер и переворот (демо)";
         g_set.stopOrders=true;
         g_set.byTrend=false;
         g_set.reverse=true;
         g_set.maPeriod=10;
         g_set.maxSpread=0.80;
         SetDistances(1.50,3.00,AT_ONCE,3.00);
        }
      else if(InpMode==BOT_PULSE)
        {
         g_set.name="Pulse по кадрам (демо)";
         g_set.stopOrders=true;
         g_set.byTrend=false;
         g_set.reverse=false;
         g_set.maPeriod=10;
         g_set.maxSpread=0.80;
         SetDistances(1.50,3.00,AT_ONCE,1.00);
        }
      else
        {
         g_set.name=(InpMode==BOT_ENGULF ? "Поглощение + тренд" : "Осторожный");
         g_set.stopOrders=false;
         g_set.byTrend=true;
         g_set.reverse=false;
         g_set.maPeriod=10;                   // быстрый тренд по 10 свечам M1
         g_set.maxSpread=0.80;
         SetDistances(0.0,0.0,AT_ONCE,0.0);   // посчитает UpdateDistances()
        }
   if(InpMAPeriod>0)
      g_set.maPeriod=InpMAPeriod;
   if(InpMaxSpread>0.0)
      g_set.maxSpread=InpMaxSpread;
  }

//+------------------------------------------------------------------+
//| Дистанции режима; заданное пользователем важнее                  |
//+------------------------------------------------------------------+
void SetDistances(const double entry,const double stop,const double trailStart,const double trail)
  {
   g_set.entry     =(InpEntry>0.0      ? InpEntry      : entry);
   g_set.stop      =(InpStopLoss>0.0   ? InpStopLoss   : stop);
   g_set.trailStart=(InpTrailStart>0.0 ? InpTrailStart : trailStart);
   g_set.trail     =(InpTrail>0.0      ? InpTrail      : trail);
  }

//+------------------------------------------------------------------+
//| «Осторожный» подстраивает дистанции под волатильность            |
//+------------------------------------------------------------------+
bool UpdateDistances()
  {
   if(InpMode!=BOT_CALM && InpMode!=BOT_ENGULF)
      return(true);
   double candle[1];
   if(BarsCalculated(g_atr)<=DAY_BARS || CopyBuffer(g_atr,0,1,1,candle)!=1 || candle[0]<=0.0)
      return(false);
   const double distance=CALM_CANDLES*candle[0];
   SetDistances(distance,distance,AT_ONCE,1.0); // стоп при входе по волатильности, трейлинг $1
   return(true);
  }

//+------------------------------------------------------------------+
//| Тренд: последняя свеча закрылась выше или ниже красной линии     |
//+------------------------------------------------------------------+
bool UpdateTrend()
  {
   g_trend=0;
   double line[1];
   const double lastClose=iClose(_Symbol,PERIOD_M1,1);
   if(BarsCalculated(g_ma)>g_set.maPeriod && CopyBuffer(g_ma,0,1,1,line)==1 && lastClose>0.0)
      g_trend=(lastClose>line[0] ? 1 : -1);
   return(g_trend!=0 || !g_set.byTrend);
  }

//+------------------------------------------------------------------+
//| Началась новая минутная свеча                                    |
//+------------------------------------------------------------------+
bool IsNewBar()
  {
   const datetime bar=iTime(_Symbol,PERIOD_M1,0);
   if(bar==0 || bar==g_bar)
      return(false);
   const bool first=(g_bar==0);        // бот запущен посреди свечи - ждём следующую
   g_bar=bar;
   return(!first);
  }

//+------------------------------------------------------------------+
//| Торговля запрещена терминалом, счётом или брокером               |
//+------------------------------------------------------------------+
string Blocked()
  {
   if(MQLInfoInteger(MQL_TESTER)!=0)
      return("");
   if(TerminalInfoInteger(TERMINAL_TRADE_ALLOWED)==0)
      return("включите кнопку «Алготрейдинг» вверху терминала");
   if(MQLInfoInteger(MQL_TRADE_ALLOWED)==0)
      return("нажмите F7 и разрешите боту торговать");
   if(TerminalInfoInteger(TERMINAL_CONNECTED)==0)
      return("нет связи с сервером брокера");
   if(AccountInfoInteger(ACCOUNT_TRADE_ALLOWED)==0 || AccountInfoInteger(ACCOUNT_TRADE_EXPERT)==0)
      return("счёт не разрешает торговлю советникам");
   if(SymbolInfoInteger(_Symbol,SYMBOL_TRADE_MODE)==SYMBOL_TRADE_MODE_DISABLED)
      return("брокер не разрешает торговать "+_Symbol);
   return("");
  }

//+------------------------------------------------------------------+
//| Пора закрыть всё: дневной лимит убытка или вечер пятницы         |
//+------------------------------------------------------------------+
string TimeToStop()
  {
   if(InpDayLoss>0.0 && !g_dayStop && DayLeft()+(g_pos.ticket!=0 ? g_pos.profit : 0.0)<=0.0)
     {
      g_dayStop=true;
      Print("GoldTrailBot: дневной лимит убытка ",DoubleToString(InpDayLoss,1),"%, торговля остановлена до завтра");
     }
   if(g_dayStop)
      return("дневной лимит убытка, стоп до завтра");

   MqlDateTime t;
   TimeToStruct(g_tick.time,t);
   if(InpFridayHour>0 && ((t.day_of_week==5 && t.hour>=InpFridayHour) || t.day_of_week==6 || t.day_of_week==0))
      return("выходные, жду понедельника");
   return("");
  }

//--- сколько ещё можно потерять сегодня до дневного лимита
double DayLeft()
  {
   const double dayStart=AccountInfoDouble(ACCOUNT_BALANCE)-g_dayProfit;
   return(dayStart*InpDayLoss/100.0+g_dayProfit);
  }

//+------------------------------------------------------------------+
//| Время без новых входов                                           |
//+------------------------------------------------------------------+
string TimeToRest()
  {
   if(!g_ready)
     {
      const int need=(int)MathMax(g_set.maPeriod,DAY_BARS)+1;
      return(StringFormat("загружаю историю M1: %d из %d свечей",Bars(_Symbol,PERIOD_M1),need));
     }
   MqlDateTime t;
   TimeToStruct(g_tick.time,t);
   const bool inHours=(InpHourFrom==InpHourTo ||
                       (InpHourFrom<InpHourTo ? t.hour>=InpHourFrom && t.hour<InpHourTo
                                              : t.hour>=InpHourFrom || t.hour<InpHourTo));
   if(!inHours)
      return(StringFormat("перерыв, торгую с %02d:00 до %02d:00",InpHourFrom,InpHourTo));
   return("");
  }

//+------------------------------------------------------------------+
//| Находим свои сделки и отложенные ордера                          |
//+------------------------------------------------------------------+
void FindTrades()
  {
   g_pos.ticket=0;
   g_old.ticket=0;
   g_extra.ticket=0;
   g_stops[0].ticket=0;
   g_stops[1].ticket=0;

   for(int i=PositionsTotal()-1; i>=0; i--)
     {
      const ulong ticket=PositionGetTicket(i);
      if(ticket==0 || PositionGetString(POSITION_SYMBOL)!=_Symbol || PositionGetInteger(POSITION_MAGIC)!=InpMagic)
         continue;
      TradeInfo p;
      p.ticket=ticket;
      p.dir   =(PositionGetInteger(POSITION_TYPE)==POSITION_TYPE_BUY ? 1 : -1);
      p.price =PositionGetDouble(POSITION_PRICE_OPEN);
      p.sl    =PositionGetDouble(POSITION_SL);
      p.tp    =PositionGetDouble(POSITION_TP);
      p.lot   =PositionGetDouble(POSITION_VOLUME);
      p.profit=PositionGetDouble(POSITION_PROFIT)+PositionGetDouble(POSITION_SWAP);
      p.opened=PositionGetInteger(POSITION_TIME_MSC);
      //--- ведём только самую новую сделку, прежнюю закроет OnTick()
      if(g_pos.ticket==0)
         g_pos=p;
      else
         if(p.opened>g_pos.opened || (p.opened==g_pos.opened && p.ticket>g_pos.ticket))
           {
            g_old=g_pos;
            g_pos=p;
           }
         else
            g_old=p;
     }

   for(int i=OrdersTotal()-1; i>=0; i--)
     {
      const ulong ticket=OrderGetTicket(i);
      if(ticket==0 || OrderGetString(ORDER_SYMBOL)!=_Symbol || OrderGetInteger(ORDER_MAGIC)!=InpMagic)
         continue;
      const long type=OrderGetInteger(ORDER_TYPE);
      if(type!=ORDER_TYPE_BUY_STOP && type!=ORDER_TYPE_SELL_STOP)
         continue;
      const int k=(type==ORDER_TYPE_BUY_STOP ? 0 : 1);
      if(g_stops[k].ticket!=0)
         g_extra=g_stops[k];           // второй такой же ордер: ответ брокера потерялся
      g_stops[k].ticket=ticket;
      g_stops[k].dir   =(k==0 ? 1 : -1);
      g_stops[k].price =OrderGetDouble(ORDER_PRICE_OPEN);
      g_stops[k].sl    =OrderGetDouble(ORDER_SL);
      g_stops[k].tp    =OrderGetDouble(ORDER_TP);
      g_stops[k].lot   =OrderGetDouble(ORDER_VOLUME_CURRENT);
      g_seenAt[k]      =g_tick.time;
     }
  }

//+------------------------------------------------------------------+
//| Трейлинг: стоп-лосс двигается только в сторону прибыли           |
//+------------------------------------------------------------------+
void TrailPosition()
  {
   if(g_pos.ticket==0)
      return;
   const double price=(g_pos.dir>0 ? g_tick.bid : g_tick.ask);   // по этой цене сделка закроется
   double distance=0.0;
   if((price-g_pos.price)*g_pos.dir>=g_set.trailStart)
      distance=g_set.trail;
   else
      if(g_pos.sl==0.0)
         distance=g_set.stop;          // сделка осталась без стоп-лосса - ставим
   if(distance<=0.0)
      return;

   const double sl=Norm(price-g_pos.dir*MathMax(distance,MinGap()));
   if(g_pos.sl>0.0 && ((sl-g_pos.sl)*g_pos.dir<Step(distance) || Frozen(price,g_pos.sl)))
      return;
   MqlTradeRequest r={};
   r.action  =TRADE_ACTION_SLTP;
   r.position=g_pos.ticket;
   r.sl      =sl;
   r.tp      =g_pos.tp;
   Send(r,"подвинуть стоп-лосс");
  }

//+------------------------------------------------------------------+
//| BUY STOP и SELL STOP следуют за ценой                            |
//+------------------------------------------------------------------+
void ManageStopOrders()
  {
   const double spread=g_tick.ask-g_tick.bid;
   const double distance=MathMax(g_set.entry,MinGap());
   for(int k=0; k<2; k++)
     {
      const int dir=(k==0 ? 1 : -1);
      bool want=(!g_set.byTrend || g_trend==dir);
      if(g_pos.ticket!=0)              // в сделке нужен только встречный ордер для переворота
         want=(g_set.reverse && g_hedging && g_pos.dir==-dir);
      if(!want)
        {
         DeleteStop(g_stops[k]);
         continue;
        }
      const double from=(dir>0 ? g_tick.ask : g_tick.bid);
      const double price=Norm(from+dir*distance);
      const double sl=Norm(price-dir*(spread+MathMax(g_set.stop,MinGap())));
      if(g_stops[k].ticket!=0)
        {
         if((g_stops[k].price-price)*dir>=Step(distance) && !Frozen(from,g_stops[k].price))
            MoveStop(g_stops[k],price,sl);
        }
      else
         if(g_tick.time-g_seenAt[k]>=2)   // терминал показывает новые ордера и сделки с задержкой
            PlaceStop(k,price,sl);
     }
  }

// Пара стоп-ордеров приближённо следует за ценой в обе стороны.
// Ордера независимы у брокера: удаление второго не атомарно.
bool PulseNeedsMove(const double current,const double target,const double threshold)
  {
   return(MathAbs(current-target)>=threshold);
  }

void ManagePulseOrders()
  {
   if(g_pos.ticket!=0 || g_old.ticket!=0 || g_extra.ticket!=0)
      return; // удаление уже запрошено в OnTick; не ставим новые
   if(!SpreadOk())
     {
      DeleteStops();
      return;
     }
   const double spread=g_tick.ask-g_tick.bid;
   const double distance=MathMax(g_set.entry,MinGap());
   for(int k=0;k<2;k++)
     {
      const int dir=(k==0 ? 1 : -1);
      const double from=(dir>0 ? g_tick.ask : g_tick.bid);
      const double price=Norm(from+dir*distance);
      const double sl=Norm(price-dir*(spread+MathMax(g_set.stop,MinGap())));
      if(g_stops[k].ticket!=0)
        {
         if(g_tick.time>g_pulseMoveAt[k] &&
            PulseNeedsMove(g_stops[k].price,price,Step(distance)) &&
            !Frozen(from,g_stops[k].price))
           {
            g_pulseMoveAt[k]=g_tick.time;
            MoveStop(g_stops[k],price,sl);
           }
        }
      else if(g_tick.time-g_seenAt[k]>=2)
         PlaceStop(k,price,sl);
     }
  }

// При отсутствии позиции пара следует за ценой в обе стороны. В позиции
// оставляем только встречный ордер и подтягиваем его вслед за прибылью.
void ManageReverseOrders()
  {
   if(g_old.ticket!=0 || g_extra.ticket!=0)
      return;
   if(!SpreadOk())
     {
      DeleteStops();
      return;
     }
   if(g_pos.ticket==0)
     {
      ManagePulseOrders();
      return;
     }
   const int same=(g_pos.dir>0 ? 0 : 1);
   const int opposite=1-same;
   if(g_stops[same].ticket!=0)
     {
      DeleteStop(g_stops[same]);
      return; // дождаться подтверждения удаления
     }
   const int dir=(opposite==0 ? 1 : -1);
   const double from=(dir>0 ? g_tick.ask : g_tick.bid);
   const double distance=MathMax(g_set.entry,MinGap());
   const double price=Norm(from+dir*distance);
   const double spread=g_tick.ask-g_tick.bid;
   const double sl=Norm(price-dir*(spread+MathMax(g_set.stop,MinGap())));
   if(g_stops[opposite].ticket!=0)
     {
      // Отступ только уменьшается относительно движения в пользу позиции.
      if(g_tick.time>g_pulseMoveAt[opposite] &&
         (g_stops[opposite].price-price)*dir>=Step(distance) &&
         !Frozen(from,g_stops[opposite].price))
        {
         g_pulseMoveAt[opposite]=g_tick.time;
         MoveStop(g_stops[opposite],price,sl);
        }
     }
   else if(g_tick.time-g_seenAt[opposite]>=2)
      PlaceStop(opposite,price,sl);
  }

// Две закрытые свечи M1: тело последней покрывает тело предыдущей.
// Один общий край допустим, оба одинаковых края — нет. Фитили не учитываются.
int EngulfingSignal()
  {
   const double o1=iOpen(_Symbol,PERIOD_M1,1), c1=iClose(_Symbol,PERIOD_M1,1);
   const double o2=iOpen(_Symbol,PERIOD_M1,2), c2=iClose(_Symbol,PERIOD_M1,2);
   if(o1<=0.0 || c1<=0.0 || o2<=0.0 || c2<=0.0)
      return(0);
   if(c2<o2 && c1>o1 && o1<=c2 && c1>=o2 && (o1<c2 || c1>o2))
      return(1);
   if(c2>o2 && c1<o1 && o1>=c2 && c1<=o2 && (o1>c2 || c1<o2))
      return(-1);
   return(0);
  }

//+------------------------------------------------------------------+
//| Вход по рынку с фильтрами выбранного режима                     |
//+------------------------------------------------------------------+
void EnterOnCandle()
  {
   if(g_pos.ticket!=0 || !SpreadOk())
      return;
   if(g_trend==0)
      return;
   if(InpMode==BOT_ENGULF && EngulfingSignal()!=g_trend)
      return;
   if(InpMode==BOT_VIDEO1)
     {
      const double body=iClose(_Symbol,PERIOD_M1,1)-iOpen(_Symbol,PERIOD_M1,1);
      if(body*g_trend<=0.0)            // прошлая свеча должна закрыться по тренду
         return;
     }
   const double enterAt=(g_trend>0 ? g_tick.ask : g_tick.bid);
   const double leaveAt=(g_trend>0 ? g_tick.bid : g_tick.ask);
   const double sl=Norm(leaveAt-g_trend*MathMax(g_set.stop,MinGap()));
   const double lot=CalcLot(g_trend,enterAt,sl);
   if(lot<=0.0)
      return;
   MqlTradeRequest r={};
   r.action      =TRADE_ACTION_DEAL;
   r.type        =(g_trend>0 ? ORDER_TYPE_BUY : ORDER_TYPE_SELL);
   r.volume      =lot;
   r.price       =enterAt;
   r.sl          =sl;
   r.deviation   =Deviation();
   r.type_filling=MarketFilling();
   // Даже при отказе возможна задержка ответа/отображения на сервере.
   g_marketNext=g_tick.time+2;
   Send(r,"открыть сделку");
  }

//+------------------------------------------------------------------+
//| Торговые операции                                                |
//+------------------------------------------------------------------+
void PlaceStop(const int k,const double price,const double sl)
  {
   if(!SpreadOk())
      return;
   const double lot=CalcLot(k==0 ? 1 : -1,price,sl);
   if(lot<=0.0)
      return;
   MqlTradeRequest r={};
   r.action      =TRADE_ACTION_PENDING;
   r.type        =(k==0 ? ORDER_TYPE_BUY_STOP : ORDER_TYPE_SELL_STOP);
   r.volume      =lot;
   r.price       =price;
   r.sl          =sl;
   r.type_filling=g_stopFilling;
   SetLifetime(r);
   if(Send(r,"поставить стоп-ордер"))
      g_seenAt[k]=g_tick.time;
  }

void MoveStop(const TradeInfo &order,const double price,const double sl)
  {
   MqlTradeRequest r={};
   r.action=TRADE_ACTION_MODIFY;
   r.order =order.ticket;
   r.price =price;
   r.sl    =sl;
   r.tp    =order.tp;
   SetLifetime(r);
   Send(r,"подвинуть стоп-ордер");
  }

void DeleteStop(const TradeInfo &order)
  {
   if(order.ticket==0 || Frozen(order.dir>0 ? g_tick.ask : g_tick.bid,order.price))
      return;
   MqlTradeRequest r={};
   r.action=TRADE_ACTION_REMOVE;
   r.order =order.ticket;
   Send(r,"удалить стоп-ордер");
  }

void DeleteStops()
  {
   DeleteStop(g_stops[0]);
   DeleteStop(g_stops[1]);
  }

void ClosePosition(const TradeInfo &pos)
  {
   MqlTradeRequest r={};
   r.action      =TRADE_ACTION_DEAL;
   r.position    =pos.ticket;
   r.type        =(pos.dir>0 ? ORDER_TYPE_SELL : ORDER_TYPE_BUY);
   r.volume      =pos.lot;
   r.price       =(pos.dir>0 ? g_tick.bid : g_tick.ask);
   r.deviation   =Deviation();
   r.type_filling=MarketFilling();
   Send(r,"закрыть сделку");
  }

//+------------------------------------------------------------------+
//| Отправка запроса брокеру и разбор отказов                        |
//+------------------------------------------------------------------+
bool Send(MqlTradeRequest &r,const string what)
  {
   if(g_tick.time<g_pauseUntil)
      return(false);
   r.symbol =_Symbol;
   r.magic  =(ulong)InpMagic;
   r.comment="GoldTrailBot";
   MqlTradeResult res={};
   const bool sent=OrderSend(r,res);
   const int  code=(int)res.retcode;
   if(code==TRADE_RETCODE_NO_CHANGES ||
      (sent && (code==TRADE_RETCODE_DONE || code==TRADE_RETCODE_PLACED || code==TRADE_RETCODE_DONE_PARTIAL)))
     {
      g_fails=0;
      return(true);
     }

   int    pause=0;                     // 0 = цена успела уйти, повторим на следующем тике
   bool   tooClose=false;
   string text="цена изменилась, повторяю";
   switch(code)
     {
      case TRADE_RETCODE_INVALID_STOPS:
      case TRADE_RETCODE_INVALID_PRICE:
         text="слишком близко к цене";
         tooClose=true;
         break;
      case TRADE_RETCODE_REQUOTE:
      case TRADE_RETCODE_PRICE_CHANGED:
      case TRADE_RETCODE_PRICE_OFF:
      case TRADE_RETCODE_INVALID:
      case TRADE_RETCODE_REJECT:
      case TRADE_RETCODE_ORDER_CHANGED:
      case TRADE_RETCODE_POSITION_CLOSED:
      case TRADE_RETCODE_FROZEN:
      case TRADE_RETCODE_LOCKED:
         break;
      case TRADE_RETCODE_INVALID_FILL:
         g_stopFilling=MarketFilling();
         text="меняю тип исполнения";
         pause=1;
         break;
      case TRADE_RETCODE_NO_MONEY:
         NoEntry(60,"не хватает свободных средств");
         return(false);
      case TRADE_RETCODE_MARKET_CLOSED:
         text="рынок закрыт";
         pause=30;
         break;
      case TRADE_RETCODE_TOO_MANY_REQUESTS:
         text="слишком много запросов, пауза";
         pause=10;
         break;
      case TRADE_RETCODE_CLIENT_DISABLES_AT:
      case TRADE_RETCODE_SERVER_DISABLES_AT:
      case TRADE_RETCODE_TRADE_DISABLED:
         text="автоторговля запрещена на этом счёте";
         pause=30;
         break;
      case TRADE_RETCODE_CONNECTION:
      case TRADE_RETCODE_TIMEOUT:
         text="нет связи с сервером брокера";
         pause=5;
         break;
      default:
         text="ошибка брокера "+IntegerToString(code);
         pause=5;
     }
   if(pause==0 && ++g_fails>=5)        // пять отказов подряд - это уже не случайность
     {
      g_fails=0;
      if(tooClose && g_learnedGap<5.0)
        {
         g_learnedGap=MathMax(g_learnedGap*1.5,2.0*(g_tick.ask-g_tick.bid)+g_tickSize);
         Print("GoldTrailBot: брокер не принимает стопы так близко, отступ теперь $",DoubleToString(g_learnedGap,2));
        }
      else
         pause=5;
     }
   if(pause>0)
     {
      g_error=text;
      g_pauseUntil=g_tick.time+pause;
     }
   Log(StringFormat("не удалось %s: %s (код %d)",what,text,code));
   return(false);
  }

//--- пауза только для входов: открытую сделку бот продолжает вести
void NoEntry(const int seconds,const string text)
  {
   g_error=text;
   g_noEntryUntil=g_tick.time+seconds;
   Log(text);
  }

//--- одинаковые сообщения пишем в журнал не чаще раза в минуту
void Log(const string text)
  {
   if(text==g_logText && g_tick.time-g_logTime<60)
      return;
   g_logText=text;
   g_logTime=g_tick.time;
   Print("GoldTrailBot: ",text);
  }

//+------------------------------------------------------------------+
//| Объём сделки; 0 = войти нельзя                                   |
//+------------------------------------------------------------------+
double CalcLot(const int dir,const double price,const double sl)
  {
   const ENUM_ORDER_TYPE type=(dir>0 ? ORDER_TYPE_BUY : ORDER_TYPE_SELL);
   double lotResult=0.0;               // результат одного лота, если сработает стоп-лосс
   if(!OrderCalcProfit(type,_Symbol,1.0,price,sl,lotResult) || lotResult>=0.0)
     {
      NoEntry(10,"не удалось посчитать убыток по стопу");
      return(0.0);
     }
   double lot=InpLot;
   if(InpRiskPercent>0.0)
      lot=AccountInfoDouble(ACCOUNT_BALANCE)*InpRiskPercent/100.0/(-lotResult);

   const double lotMin =SymbolInfoDouble(_Symbol,SYMBOL_VOLUME_MIN);
   const double lotStep=SymbolInfoDouble(_Symbol,SYMBOL_VOLUME_STEP);
   if(lotStep>0.0)
      lot=MathFloor(lot/lotStep+0.000001)*lotStep;
   lot=NormalizeDouble(MathMin(lot,SymbolInfoDouble(_Symbol,SYMBOL_VOLUME_MAX)),8);
   if(lot<lotMin)
     {
      NoEntry(300,StringFormat("лот меньше минимального у брокера (%.2f)",lotMin));
      return(0.0);
     }

   const double loss=-lotResult*lot;
   if(InpDayLoss>0.0 && loss>DayLeft())
     {
      NoEntry(300,StringFormat("риск сделки %.2f больше лимита на сегодня %.2f",loss,DayLeft()));
      return(0.0);
     }
   double margin=0.0;
   if(OrderCalcMargin(type,_Symbol,lot,price,margin) && margin>AccountInfoDouble(ACCOUNT_MARGIN_FREE))
     {
      NoEntry(300,StringFormat("не хватает средств для лота %.2f",lot));
      return(0.0);
     }
   return(lot);
  }

//+------------------------------------------------------------------+
//| Правила брокера                                                  |
//+------------------------------------------------------------------+
//--- ближе этого расстояния к цене брокер не принимает стопы
double MinGap()
  {
   const double stops =(double)SymbolInfoInteger(_Symbol,SYMBOL_TRADE_STOPS_LEVEL);
   const double freeze=(double)SymbolInfoInteger(_Symbol,SYMBOL_TRADE_FREEZE_LEVEL);
   return(MathMax(MathMax(stops,freeze)*_Point,g_learnedGap)+g_tickSize);
  }

//--- уровень так близко к цене, что брокер запрещает его менять
bool Frozen(const double price,const double level)
  {
   const double freeze=(double)SymbolInfoInteger(_Symbol,SYMBOL_TRADE_FREEZE_LEVEL)*_Point;
   return(freeze>0.0 && MathAbs(price-level)<=freeze);
  }

//--- мельче этого шага ордера не двигаем, чтобы не засыпать сервер запросами
double Step(const double distance)
  {
   return(MathMax(distance*0.10,g_tickSize)-0.000001);
  }

double Norm(const double price)
  {
   return(NormalizeDouble(MathRound(price/g_tickSize)*g_tickSize,_Digits));
  }

bool SpreadOk()
  {
   return(g_tick.ask-g_tick.bid<=g_set.maxSpread+0.000001);
  }

ulong Deviation()
  {
   return((ulong)MathRound(0.30/_Point));   // допустимое проскальзывание $0.30
  }

ENUM_ORDER_TYPE_FILLING MarketFilling()
  {
   const long flags=SymbolInfoInteger(_Symbol,SYMBOL_FILLING_MODE);
   if((flags&SYMBOL_FILLING_FOK)!=0)
      return(ORDER_FILLING_FOK);
   if((flags&SYMBOL_FILLING_IOC)!=0)
      return(ORDER_FILLING_IOC);
   return(ORDER_FILLING_RETURN);
  }

//--- если компьютер выключится, стоп-ордер сам исчезнет в конце дня
void SetLifetime(MqlTradeRequest &r)
  {
   const long modes=SymbolInfoInteger(_Symbol,SYMBOL_EXPIRATION_MODE);
   if((modes&SYMBOL_EXPIRATION_DAY)!=0)
      r.type_time=ORDER_TIME_DAY;
   else
      if((modes&SYMBOL_EXPIRATION_GTC)!=0)
         r.type_time=ORDER_TIME_GTC;
      else
        {
         r.type_time =ORDER_TIME_SPECIFIED;
         r.expiration=g_tick.time+86400;
        }
  }

//+------------------------------------------------------------------+
//| Результат бота за день                                           |
//+------------------------------------------------------------------+
void UpdateDay()
  {
   const datetime day=g_tick.time-g_tick.time%86400;
   if(day!=g_day)
     {
      g_day=day;
      g_dayProfit=0.0;
      g_dayTrades=0;
      g_dayStop=false;
      g_dayDirty=true;
      g_lastDeal=0;
      ArrayResize(g_ids,0);
      if(g_pos.ticket!=0 && PositionSelectByTicket(g_pos.ticket))
         AddId(PositionGetInteger(POSITION_IDENTIFIER));   // сделка перешла через полночь
     }
   if(!g_dayDirty && g_tick.time-g_dayChecked<30)
      return;
   if(!HistorySelect(g_day,g_tick.time+86400))
      return;
   g_dayDirty=false;
   g_dayChecked=g_tick.time;

   const int total=HistoryDealsTotal();
   int first=total;
   while(first>0 && HistoryDealGetTicket(first-1)>g_lastDeal)
      first--;
   for(int i=first; i<total; i++)
     {
      const ulong deal=HistoryDealGetTicket(i);
      if(deal==0)
         continue;
      g_lastDeal=deal;
      if(HistoryDealGetString(deal,DEAL_SYMBOL)!=_Symbol)
         continue;
      //--- закрытая с телефона сделка приходит с magic 0, поэтому узнаём её по номеру позиции
      const long id  =HistoryDealGetInteger(deal,DEAL_POSITION_ID);
      const bool mine=(HistoryDealGetInteger(deal,DEAL_MAGIC)==InpMagic);
      if(HistoryDealGetInteger(deal,DEAL_ENTRY)==DEAL_ENTRY_IN)
        {
         if(!mine)
            continue;
         AddId(id);
        }
      else
        {
         if(!mine && !HasId(id))
            continue;
         g_dayTrades++;
        }
      g_dayProfit+=HistoryDealGetDouble(deal,DEAL_PROFIT)+HistoryDealGetDouble(deal,DEAL_SWAP)+
                   HistoryDealGetDouble(deal,DEAL_COMMISSION)+HistoryDealGetDouble(deal,DEAL_FEE);
     }
  }

void AddId(const long id)
  {
   const int n=ArraySize(g_ids);
   ArrayResize(g_ids,n+1,1000);
   g_ids[n]=id;
  }

bool HasId(const long id)
  {
   for(int i=ArraySize(g_ids)-1; i>=0; i--)
      if(g_ids[i]==id)
         return(true);
   return(false);
  }

//+------------------------------------------------------------------+
//| График: красная линия, цвета как в видео                         |
//+------------------------------------------------------------------+
void PrepareChart()
  {
   if(_Period==PERIOD_M1 && ChartIndicatorAdd(0,0,g_ma))
      g_maName=ChartIndicatorName(0,0,ChartIndicatorsTotal(0,0)-1);
   if(!InpDarkChart)
      return;
   Look(CHART_MODE,CHART_CANDLES);
   Look(CHART_SHOW_GRID,0);
   Look(CHART_SHOW_ASK_LINE,1);
   Look(CHART_COLOR_BACKGROUND,clrBlack);
   Look(CHART_COLOR_FOREGROUND,clrSilver);
   Look(CHART_COLOR_CHART_UP,C'38,166,154');
   Look(CHART_COLOR_CANDLE_BULL,C'38,166,154');
   Look(CHART_COLOR_CHART_DOWN,C'239,83,80');
   Look(CHART_COLOR_CANDLE_BEAR,C'239,83,80');
   ChartRedraw();
  }

//--- меняем свойство графика и запоминаем, каким оно было
void Look(const ENUM_CHART_PROPERTY_INTEGER id,const long value)
  {
   const int n=ArraySize(g_lookId);
   ArrayResize(g_lookId,n+1);
   ArrayResize(g_lookOld,n+1);
   g_lookId[n]=id;
   g_lookOld[n]=ChartGetInteger(0,id);
   ChartSetInteger(0,id,value);
  }

void RestoreChart()
  {
   if(g_maName!="")
      ChartIndicatorDelete(0,0,g_maName);
   g_maName="";
   for(int i=0; i<ArraySize(g_lookId); i++)
      ChartSetInteger(0,g_lookId[i],g_lookOld[i]);
   ArrayResize(g_lookId,0);
   ArrayResize(g_lookOld,0);
   ChartRedraw();
  }

//+------------------------------------------------------------------+
//| Панель (подпись на графике вмещает не больше 63 символов)        |
//+------------------------------------------------------------------+
void ShowPanel()
  {
   const string money=" "+AccountInfoString(ACCOUNT_CURRENCY);
   const double spread=g_tick.ask-g_tick.bid;
   string status="работаю, жду сигнал";
   color  tone=clrLimeGreen;
   if(g_status!="")
     {
      status=g_status;
      tone=clrOrange;
     }
   else
      if(g_pos.ticket!=0)
         status="в сделке, веду стоп за ценой";
      else
         if(g_stops[0].ticket!=0 || g_stops[1].ticket!=0)
            status="стоп-ордер идёт за ценой, жду импульс";
         else
            if(!SpreadOk())
              {
               status=StringFormat("спред %.2f$ больше %.2f$, не вхожу",spread,g_set.maxSpread);
               tone=clrOrange;
              }

   string trade="нет";
   color  tradeTone=clrSilver;
   if(g_pos.ticket!=0)
     {
      trade=StringFormat("%s %.2f, %+.2f",g_pos.dir>0 ? "BUY" : "SELL",g_pos.lot,g_pos.profit)+money;
      const double locked=(g_pos.sl-g_pos.price)*g_pos.dir;
      if(g_pos.sl>0.0 && locked>0.0)
         trade+=StringFormat(", стоп в плюсе +%.2f$",locked);
      tradeTone=(g_pos.profit>=0.0 ? clrDodgerBlue : clrTomato);
     }

   const string trend=(g_trend>0 ? "вверх" : (g_trend<0 ? "вниз" : "считаю"));

   Panel(0,"GoldTrailBot, режим «"+g_set.name+"»",clrWhite);
   Panel(1,status,tone);
   Panel(2,"Тренд: "+trend,clrSilver);
   Panel(3,StringFormat("Спред %.2f$, стоп %.2f$, трейлинг %.2f$",spread,g_set.stop,g_set.trail),clrSilver);
   Panel(4,"Сделка: "+trade,tradeTone);
   Panel(5,StringFormat("Сегодня: %+.2f",g_dayProfit)+money+", сделок "+IntegerToString(g_dayTrades),
         g_dayProfit<0.0 ? clrTomato : clrSilver);
   ChartRedraw();
  }

void Panel(const int line,const string text,const color tone)
  {
   const int lines=6;
   const double dpi=(double)TerminalInfoInteger(TERMINAL_SCREEN_DPI)/96.0;   // экран с масштабом 125-200%
   const string box=PANEL+"box";
   if(ObjectFind(0,box)<0)
     {
      ObjectCreate(0,box,OBJ_RECTANGLE_LABEL,0,0,0);
      ObjectSetInteger(0,box,OBJPROP_CORNER,CORNER_LEFT_LOWER);
      ObjectSetInteger(0,box,OBJPROP_XDISTANCE,(int)(8*dpi));
      ObjectSetInteger(0,box,OBJPROP_YDISTANCE,(int)((lines*19+18)*dpi));
      ObjectSetInteger(0,box,OBJPROP_XSIZE,(int)(370*dpi));
      ObjectSetInteger(0,box,OBJPROP_YSIZE,(int)((lines*19+10)*dpi));
      ObjectSetInteger(0,box,OBJPROP_BGCOLOR,C'24,26,32');
      ObjectSetInteger(0,box,OBJPROP_BORDER_TYPE,BORDER_FLAT);
      ObjectSetInteger(0,box,OBJPROP_COLOR,C'60,64,72');
      ObjectSetInteger(0,box,OBJPROP_SELECTABLE,false);
      ObjectSetInteger(0,box,OBJPROP_HIDDEN,true);
     }
   const string name=PANEL+IntegerToString(line);
   if(ObjectFind(0,name)<0)
     {
      ObjectCreate(0,name,OBJ_LABEL,0,0,0);
      ObjectSetInteger(0,name,OBJPROP_CORNER,CORNER_LEFT_LOWER);
      ObjectSetInteger(0,name,OBJPROP_XDISTANCE,(int)(18*dpi));
      ObjectSetInteger(0,name,OBJPROP_YDISTANCE,(int)(((lines-line)*19+12)*dpi));
      ObjectSetInteger(0,name,OBJPROP_FONTSIZE,line==0 ? 10 : 9);
      ObjectSetString(0,name,OBJPROP_FONT,"Segoe UI");
      ObjectSetInteger(0,name,OBJPROP_SELECTABLE,false);
      ObjectSetInteger(0,name,OBJPROP_HIDDEN,true);
     }
   ObjectSetString(0,name,OBJPROP_TEXT,text);
   ObjectSetInteger(0,name,OBJPROP_COLOR,tone);
  }
//+------------------------------------------------------------------+
