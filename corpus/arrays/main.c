#include <stdio.h>
int main(void) {
    int a[10];
    for (int i = 0; i < 10; i++) a[i] = i * i;
    int sum = 0, max = a[0];
    for (int i = 0; i < 10; i++) { sum += a[i]; if (a[i] > max) max = a[i]; }
    printf("sum=%d max=%d\n", sum, max);
    for (int i = 0, j = 9; i < j; i++, j--) { int t = a[i]; a[i] = a[j]; a[j] = t; }
    for (int i = 0; i < 10; i++) printf("%d ", a[i]);
    printf("\n");
    return 0;
}
