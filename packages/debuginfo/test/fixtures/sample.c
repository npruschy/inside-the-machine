#include <stdint.h>
struct point { int x; int y; };
enum color { RED, GREEN = 4 };
typedef struct point pt_t;
int g_counter = 5;
static int scale(int v, const char *label) {
  int arr[4];
  struct point p = { v, 2 };
  for (int i = 0; i < 4; i++) { int sq = i * v; arr[i] = sq; }
  return arr[3] + p.x + g_counter + (label ? 1 : 0);
}
int main(void) { pt_t q = { 1, 2 }; enum color c = GREEN; return scale(q.x, "a") + c; }
