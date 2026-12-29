"""Unit tests for the actual Pulse order-management functions using broker stubs.

Run python3 -m unittest discover -s tests -v. Does not simulate fills, MetaTrader,
broker failures, or prove profitability.
"""
import pathlib
import subprocess
import tempfile
import unittest


class PulseTests(unittest.TestCase):
    def test_order_management(self):
        source = (pathlib.Path(__file__).resolve().parents[1] / 'mt5' / 'GoldTrailBot.mq5').read_text(encoding='utf-8-sig')
        start = source.index('bool PulseNeedsMove(')
        end = source.index('// Две закрытые свечи M1:', start)
        functions = source[start:end]
        harness = r'''
#include <cassert>
#include <cmath>
#include <algorithm>
using datetime=long long;
struct TradeInfo { unsigned long ticket=0; int dir=0; double price=0,sl=0; };
struct Setup { double entry=1.5,stop=3; } g_set;
struct Tick { double bid=100,ask=100.2; datetime time=100; } g_tick;
TradeInfo g_pos,g_old,g_extra,g_stops[2];
datetime g_seenAt[2]={0,0},g_pulseMoveAt[2]={0,0};
int deletes=0,places=0,moves=0; bool wide=false,freeze=false;
double MathAbs(double x){return std::abs(x);}
double MathMax(double a,double b){return std::max(a,b);}
double MinGap(){return .01;}
double Step(double distance){return distance*.1-0.000001;}
double Norm(double p){return std::round(p*100.0)/100.0;}
bool SpreadOk(){return !wide;}
bool Frozen(double,double){return freeze;}
void DeleteStops(){deletes++;}
void DeleteStop(const TradeInfo&){deletes++;}
void PlaceStop(int k,double price,double sl){places++;g_stops[k].ticket=k+1;g_stops[k].dir=k==0?1:-1;g_stops[k].price=price;g_stops[k].sl=sl;g_seenAt[k]=g_tick.time;}
void MoveStop(const TradeInfo& order,double price,double sl){moves++;int k=order.dir>0?0:1;g_stops[k].price=price;g_stops[k].sl=sl;}
''' + functions + r'''
bool near(double a,double b){return std::abs(a-b)<1e-6;}
int main(){
  ManagePulseOrders();
  assert(places==2 && near(g_stops[0].price,101.7) && near(g_stops[1].price,98.5));
  assert(near(g_stops[0].sl,98.5) && near(g_stops[1].sl,101.7));
  ManagePulseOrders(); assert(moves==0 && places==2);
  g_tick.time++;g_tick.bid+=1;g_tick.ask+=1;
  ManagePulseOrders(); assert(moves==2 && near(g_stops[0].price,102.7) && near(g_stops[1].price,99.5));
  g_tick.time++;g_tick.bid-=2;g_tick.ask-=2;
  ManagePulseOrders(); assert(moves==4 && near(g_stops[0].price,100.7) && near(g_stops[1].price,97.5));
  g_tick.bid-=1;g_tick.ask-=1;
  ManagePulseOrders(); assert(moves==4); // per-second request throttle
  g_tick.time++;freeze=true;ManagePulseOrders();assert(moves==4);freeze=false;
  g_pos.ticket=1;wide=true;ManagePulseOrders();assert(deletes==0 && places==2);
  g_pos.ticket=0;ManagePulseOrders();assert(deletes==1 && places==2);
  wide=false;g_extra.ticket=1;ManagePulseOrders();assert(places==2);
  g_extra.ticket=0;g_stops[0].ticket=0;g_seenAt[0]=g_tick.time;
  ManagePulseOrders();assert(places==2); // wait for visibility after order placement
  // Reverse mode: when flat it uses the same two-order manager.
  g_stops[0]={};g_stops[1]={};g_seenAt[0]=0;g_seenAt[1]=0;
  g_pos={};g_tick.time+=3;g_tick.bid=100;g_tick.ask=100.2;
  int before=places;ManageReverseOrders();assert(places==before+2);
  // A position exists: remove a same-direction residual order and wait.
  g_pos.ticket=20;g_pos.dir=1;int old_deletes=deletes;
  ManageReverseOrders();assert(deletes==old_deletes+1);
  g_stops[0]={};g_tick.time++;g_tick.bid=102;g_tick.ask=102.2;
  int old_moves=moves;ManageReverseOrders();
  assert(moves==old_moves+1 && near(g_stops[1].price,100.5));
  // A falling price must not pull the reversal order further away.
  g_tick.time++;g_tick.bid=101.5;g_tick.ask=101.7;
  ManageReverseOrders();assert(moves==old_moves+1);
  // Never issue new orders while the previous position remains open.
  g_old.ticket=10;before=places;old_moves=moves;
  ManageReverseOrders();assert(places==before && moves==old_moves);
  g_old.ticket=0;g_pos.dir=-1;g_stops[1]={};g_stops[0]={};
  g_seenAt[0]=0;g_tick.time++;before=places;
  ManageReverseOrders();assert(places==before+1 && g_stops[0].ticket!=0);
  return 0;
}
'''
        with tempfile.TemporaryDirectory() as tmp:
            cpp = pathlib.Path(tmp) / 'pulse.cpp'
            exe = pathlib.Path(tmp) / 'pulse'
            cpp.write_text(harness, encoding='utf8')
            subprocess.run(['g++', '-std=c++17', '-Wall', '-Wextra', '-Werror', str(cpp), '-o', str(exe)], check=True)
            subprocess.run([str(exe)], check=True)


if __name__ == '__main__':
    unittest.main()
