#include <stdio.h>
int main(void) {
    int n;
    if (scanf("%d", &n) != 1) { printf("no count\n"); return 1; }
    int sum = 0, v, read = 0;
    while (read < n && scanf("%d", &v) == 1) { sum += v; read++; }
    printf("read %d numbers, sum=%d\n", read, sum);
    int bad;
    int r = scanf("%d", &bad);
    printf("next scanf returned %d\n", r);
    return 0;
}
