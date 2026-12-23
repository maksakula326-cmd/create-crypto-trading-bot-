"""Exercise the actual MQL signal function as C++ with stub candle prices.

Run: python3 -m unittest discover -s tests -v (requires g++).
This checks signal classification, not trading execution or profitability.
"""
import pathlib
import subprocess
import tempfile
import unittest


class EngulfingSignalTests(unittest.TestCase):
    def test_closed_candle_patterns(self):
        source = (pathlib.Path(__file__).resolve().parents[1] / 'mt5' / 'GoldTrailBot.mq5').read_text(encoding='utf-8-sig')
        start = source.index('int EngulfingSignal()')
        end = source.index('\n//+', start)
        function = source[start:end]
        harness = r'''
#include <cassert>
const char* _Symbol = "GOLD#";
const int PERIOD_M1 = 1;
double opens[3], closes[3];
double iOpen(const char*, int, int shift) { return opens[shift]; }
double iClose(const char*, int, int shift) { return closes[shift]; }
''' + function + r'''
void check(double o2, double c2, double o1, double c1, int expected) {
  opens[2]=o2; closes[2]=c2; opens[1]=o1; closes[1]=c1;
  assert(EngulfingSignal()==expected);
}
int main() {
  check(10, 9, 8.9, 10.1, 1); // bullish
  check(9, 10, 10.1, 8.9, -1); // bearish
  check(10, 9, 9, 10.1, 1); // one shared boundary
  check(9, 10, 10, 8.9, -1);
  check(10, 9, 9, 10, 0); // exactly equal bodies
  check(9, 10, 10, 9, 0);
  check(10, 9, 9.1, 10.1, 0); // fails to engulf one edge
  check(10, 9, 9, 9, 0); // doji
  check(9, 10, 9, 11, 0); // no opposite candle
  check(0, 9, 8, 11, 0); // missing history
  return 0;
}
'''
        with tempfile.TemporaryDirectory() as d:
            cpp = pathlib.Path(d) / 'test.cpp'
            exe = pathlib.Path(d) / 'test'
            cpp.write_text(harness, encoding='utf-8')
            subprocess.run(['g++', '-std=c++17', '-Wall', '-Wextra', '-Werror', str(cpp), '-o', str(exe)], check=True)
            subprocess.run([str(exe)], check=True)


if __name__ == '__main__':
    unittest.main()
