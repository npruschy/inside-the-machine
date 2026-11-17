#include <stdio.h>
static void swap(int *a, int *b) { int t = *a; *a = *b; *b = t; }
int main(void) {
    int x = 3, y = 8;
    swap(&x, &y);
    printf("%d %d\n", x, y);
    int arr[5] = {10, 20, 30, 40, 50};
    int *p = arr;
    printf("%d %d %d\n", *p, *(p + 2), p[4]);
    p += 3;
    printf("%d %d\n", *p, (int)(p - arr));
    *p = 99;
    printf("%d\n", arr[3]);
    return 0;
}
