#include <stdio.h>
int main(void) {
  unsigned x = 1, s = 0;
  for (unsigned i = 0; i < 1500000; i++) {
    x = x * 1664525u + 1013904223u;
    s += (x >> 16) % 97;
  }
  printf("%u %u\n", x, s);
  return 0;
}
