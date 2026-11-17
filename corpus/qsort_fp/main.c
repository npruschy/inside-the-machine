#include <stdio.h>
#include <stdlib.h>
static int by_value(const void *a, const void *b) { int x = *(const int *)a, y = *(const int *)b; return (x > y) - (x < y); }
static int by_abs_desc(const void *a, const void *b) { int x = abs(*(const int *)a), y = abs(*(const int *)b); return (y > x) - (y < x); }
int main(void) {
    int v[] = { 42, -7, 19, 0, -33, 8, 15, -2, 100, 3 };
    int n = (int)(sizeof v / sizeof v[0]);
    qsort(v, n, sizeof v[0], by_value);
    for (int i = 0; i < n; i++) printf("%d ", v[i]);
    printf("\n");
    qsort(v, n, sizeof v[0], by_abs_desc);
    for (int i = 0; i < n; i++) printf("%d ", v[i]);
    printf("\n");
    return 0;
}
