#include <stdio.h>
int main(void) {
    int sum = 0;
    for (int i = 1; i <= 100; i++) sum += i;
    printf("sum=%d\n", sum);
    int n = 0, k = 27;
    while (k != 1) { k = (k % 2) ? 3 * k + 1 : k / 2; n++; }
    printf("steps=%d\n", n);
    int t = 0;
    for (int i = 0; i < 10; i++)
        for (int j = 0; j < 10; j++)
            if ((i + j) % 3 == 0) t++;
    printf("t=%d\n", t);
    int d = 0;
    do { d += 3; } while (d < 20);
    printf("d=%d\n", d);
    return 0;
}
