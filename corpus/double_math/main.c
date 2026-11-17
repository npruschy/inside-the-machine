#include <stdio.h>
int main(void) {
    double x = 0.1, y = 0.2;
    printf("%.17g\n", x + y);
    printf("%d\n", x + y == 0.3);
    double s = 0.0;
    for (int i = 0; i < 1000; i++) s += 0.001;
    printf("%.15f\n", s);
    double p = 1.0;
    for (int i = 0; i < 30; i++) p *= 1.5;
    printf("%.6f\n", p);
    printf("%.10f %.10f\n", 22.0 / 7.0, 355.0 / 113.0);
    printf("%d %lld\n", (int)1e9, (long long)3e10);
    double inf = 1.0 / 0.0;
    printf("%d %d\n", inf > 1e308, (inf - inf) != (inf - inf));
    return 0;
}
