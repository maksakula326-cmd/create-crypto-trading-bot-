//+------------------------------------------------------------------+
//| GoldTrendIndicator: демонстрационный индикатор, не торговый бот   |
//+------------------------------------------------------------------+
#property copyright "GoldTrendIndicator"
#property version "1.10"
#property description "Учебный индикатор. Не является копией Prime Indicator."
#property indicator_chart_window
#property indicator_buffers 2
#property indicator_plots 2
#property indicator_label1 "BUY"
#property indicator_type1 DRAW_ARROW
#property indicator_color1 clrLimeGreen
#property indicator_width1 2
#property indicator_label2 "SELL"
#property indicator_type2 DRAW_ARROW
#property indicator_color2 clrTomato
#property indicator_width2 2

input int InpFast=10;             // Быстрая SMA
input int InpSlow=30;             // Медленная SMA
input int InpATR=14;              // Период ATR
input double InpStopATR=1.5;      // Стоп: множитель ATR
input double InpNeutralATR=0.10;  // Нейтральный тренд: разница SMA в долях ATR
input int InpHistory=500;        // Сколько закрытых свечей искать сигнал
input string InpObjectID="GTI";  // Уникальное имя для объектов на графике

double BuyBuffer[],SellBuffer[];
int fastHandle=INVALID_HANDLE, slowHandle=INVALID_HANDLE, atrHandle=INVALID_HANDLE;
ENUM_TIMEFRAMES frames[6]={PERIOD_M1,PERIOD_M5,PERIOD_M15,PERIOD_H1,PERIOD_H4,PERIOD_D1};
string frameNames[6]={"1m","5m","15m","1H","4H","Daily"};
int frameFast[6],frameSlow[6],frameATR[6];
string prefix;

int OnInit()
  {
   if(InpFast<1 || InpSlow<=InpFast || InpATR<1 || InpStopATR<=0 || InpNeutralATR<0 || InpHistory<2 || InpHistory>10000 || StringLen(InpObjectID)==0)
      return(INIT_PARAMETERS_INCORRECT);
   prefix="GoldTrend_"+InpObjectID+"_";
   for(int i=0;i<6;i++) { frameFast[i]=INVALID_HANDLE; frameSlow[i]=INVALID_HANDLE; frameATR[i]=INVALID_HANDLE; }
   SetIndexBuffer(0,BuyBuffer,INDICATOR_DATA);
   SetIndexBuffer(1,SellBuffer,INDICATOR_DATA);
   ArraySetAsSeries(BuyBuffer,true); ArraySetAsSeries(SellBuffer,true);
   PlotIndexSetInteger(0,PLOT_ARROW,233); PlotIndexSetInteger(1,PLOT_ARROW,234);
   PlotIndexSetDouble(0,PLOT_EMPTY_VALUE,EMPTY_VALUE); PlotIndexSetDouble(1,PLOT_EMPTY_VALUE,EMPTY_VALUE);
   IndicatorSetString(INDICATOR_SHORTNAME,"Gold Trend (учебный)");
   fastHandle=iMA(_Symbol,_Period,InpFast,0,MODE_SMA,PRICE_CLOSE);
   slowHandle=iMA(_Symbol,_Period,InpSlow,0,MODE_SMA,PRICE_CLOSE);
   atrHandle=iATR(_Symbol,_Period,InpATR);
   if(fastHandle==INVALID_HANDLE || slowHandle==INVALID_HANDLE || atrHandle==INVALID_HANDLE) return(INIT_FAILED);
   for(int i=0;i<6;i++)
     {
      frameFast[i]=iMA(_Symbol,frames[i],InpFast,0,MODE_SMA,PRICE_CLOSE);
      frameSlow[i]=iMA(_Symbol,frames[i],InpSlow,0,MODE_SMA,PRICE_CLOSE);
      frameATR[i]=iATR(_Symbol,frames[i],InpATR);
      if(frameFast[i]==INVALID_HANDLE || frameSlow[i]==INVALID_HANDLE || frameATR[i]==INVALID_HANDLE) return(INIT_FAILED);
     }
   return(INIT_SUCCEEDED);
  }

void OnDeinit(const int reason)
  {
   if(fastHandle!=INVALID_HANDLE) IndicatorRelease(fastHandle);
   if(slowHandle!=INVALID_HANDLE) IndicatorRelease(slowHandle);
   if(atrHandle!=INVALID_HANDLE) IndicatorRelease(atrHandle);
   for(int i=0;i<6;i++)
     {
      if(frameFast[i]!=INVALID_HANDLE) IndicatorRelease(frameFast[i]);
      if(frameSlow[i]!=INVALID_HANDLE) IndicatorRelease(frameSlow[i]);
      if(frameATR[i]!=INVALID_HANDLE) IndicatorRelease(frameATR[i]);
     }
   if(prefix!="") ObjectsDeleteAll(0,prefix);
  }

void Label(const string id,const string text,const int y,const color tone)
  {
   string name=prefix+id;
   if(ObjectFind(0,name)<0) ObjectCreate(0,name,OBJ_LABEL,0,0,0);
   ObjectSetInteger(0,name,OBJPROP_CORNER,CORNER_LEFT_UPPER);
   ObjectSetInteger(0,name,OBJPROP_XDISTANCE,12);
   ObjectSetInteger(0,name,OBJPROP_YDISTANCE,y);
   ObjectSetInteger(0,name,OBJPROP_COLOR,tone);
   ObjectSetInteger(0,name,OBJPROP_FONTSIZE,10);
   ObjectSetString(0,name,OBJPROP_FONT,"Arial");
   ObjectSetString(0,name,OBJPROP_TEXT,text);
   ObjectSetInteger(0,name,OBJPROP_SELECTABLE,false);
   ObjectSetInteger(0,name,OBJPROP_HIDDEN,true);
  }

void Level(const string id,const string title,const double price,const color tone)
  {
   string name=prefix+id;
   if(ObjectFind(0,name)<0) ObjectCreate(0,name,OBJ_HLINE,0,0,price);
   ObjectSetDouble(0,name,OBJPROP_PRICE,price);
   ObjectSetInteger(0,name,OBJPROP_COLOR,tone);
   ObjectSetInteger(0,name,OBJPROP_STYLE,STYLE_DASH);
   ObjectSetInteger(0,name,OBJPROP_SELECTABLE,false);
   ObjectSetInteger(0,name,OBJPROP_HIDDEN,true);
   Label("text_"+id,title+": "+DoubleToString(price,_Digits),180+20*(id=="entry" ? 0 : id=="sl" ? 1 : id=="tp1" ? 2 : id=="tp2" ? 3 : 4),tone);
  }

void ClearLevels()
  {
   string ids[5]={"entry","sl","tp1","tp2","tp3"};
   for(int j=0;j<5;j++) { ObjectDelete(0,prefix+ids[j]); ObjectDelete(0,prefix+"text_"+ids[j]); }
  }

void ShowTrends()
  {
   Label("title","Gold Trend — учебный индикатор",15,clrWhite);
   Label("note","SMA "+IntegerToString(InpFast)+"/"+IntegerToString(InpSlow)+", сигналы не являются сделками",34,clrSilver);
   for(int i=0;i<6;i++)
     {
      double f[1],s[1],a[1]; string state="нет данных"; color tone=clrSilver;
      if(CopyBuffer(frameFast[i],0,1,1,f)==1 && CopyBuffer(frameSlow[i],0,1,1,s)==1 && CopyBuffer(frameATR[i],0,1,1,a)==1 && a[0]>0)
        {
         if(f[0]-s[0]>InpNeutralATR*a[0]) { state="вверх"; tone=clrLimeGreen; }
         else if(s[0]-f[0]>InpNeutralATR*a[0]) { state="вниз"; tone=clrTomato; }
         else { state="нейтрально"; tone=clrSilver; }
        }
      Label("frame"+IntegerToString(i),frameNames[i]+": "+state,55+20*i,tone);
     }
  }

int OnCalculate(const int rates_total,const int prev_calculated,const datetime &time[],const double &open[],const double &high[],const double &low[],const double &close[],const long &tick_volume[],const long &volume[],const int &spread[])
  {
   ShowTrends();
   ArraySetAsSeries(time,true); ArraySetAsSeries(high,true); ArraySetAsSeries(low,true); ArraySetAsSeries(close,true);
   if(rates_total<InpSlow+InpATR+3) { ClearLevels(); return(0); }
   int count=MathMin(rates_total,InpHistory+2);
   double fast[],slow[],atr[];
   ArraySetAsSeries(fast,true); ArraySetAsSeries(slow,true); ArraySetAsSeries(atr,true);
   if(CopyBuffer(fastHandle,0,0,count,fast)!=count || CopyBuffer(slowHandle,0,0,count,slow)!=count || CopyBuffer(atrHandle,0,0,count,atr)!=count)
     { ClearLevels(); Label("signal","Загрузка истории...",290,clrSilver); return(0); }
   ArrayInitialize(BuyBuffer,EMPTY_VALUE); ArrayInitialize(SellBuffer,EMPTY_VALUE);
   int latest=0, direction=0;
   for(int i=count-2;i>=1;i--)
     {
      if(atr[i]<=0 || atr[i]==EMPTY_VALUE || fast[i]==EMPTY_VALUE || slow[i]==EMPTY_VALUE || fast[i+1]==EMPTY_VALUE || slow[i+1]==EMPTY_VALUE) continue;
      int dir=0;
      if(fast[i]>slow[i] && fast[i+1]<=slow[i+1]) dir=1;
      if(fast[i]<slow[i] && fast[i+1]>=slow[i+1]) dir=-1;
      if(dir==1) BuyBuffer[i]=low[i]-atr[i]*0.2;
      if(dir==-1) SellBuffer[i]=high[i]+atr[i]*0.2;
      if(dir!=0) { latest=i; direction=dir; }
     }
   if(latest==0)
     { ClearLevels(); Label("signal","Нет сигнала в выбранной истории",290,clrSilver); }
   else
     {
      double entry=close[latest],risk=InpStopATR*atr[latest];
      Label("signal",(direction>0 ? "BUY" : "SELL")+" на закрытой свече "+TimeToString(time[latest],TIME_DATE|TIME_MINUTES),290,direction>0 ? clrLimeGreen : clrTomato);
      Level("entry","Вход (цена закрытия)",entry,clrOrange);
      Level("sl","SL (расчётный)",entry-direction*risk,clrTomato);
      Level("tp1","TP1 (1R)",entry+direction*risk,clrLimeGreen);
      Level("tp2","TP2 (2R)",entry+direction*2*risk,clrLimeGreen);
      Level("tp3","TP3 (3R)",entry+direction*3*risk,clrLimeGreen);
     }
   return(rates_total);
  }
