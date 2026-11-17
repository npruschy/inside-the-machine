#include <stdio.h>
#include <stdlib.h>
static int mix(int x) { return x * 41 + x / 3 - (x % 7); }
int main(void) {
  int *v = malloc(8 * sizeof(int));
  for (int i = 0; i < 8; i++) v[i] = mix(i + 123457);
  long total = 0;
  for (int i = 0; i < 8; i++) total += v[i];
  double avg = (double)total / 8.0;
  printf("total=%ld avg=%f\n", total, avg);
  free(v);
  return 0;
}
