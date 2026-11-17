#include <stdio.h>
int main(void) {
    float a = 1.5f, b = 2.25f;
    printf("%.4f %.4f %.4f %.4f\n", a + b, a - b, a * b, a / b);
    float s = 0.0f;
    for (int i = 1; i <= 10; i++) s += 1.0f / (float)i;
    printf("harmonic=%.6f\n", s);
    printf("%d %d %d\n", (int)3.99f, (int)-3.99f, (int)(a * 10));
    printf("%d %d %d\n", a < b, a == 1.5f, b <= a);
    float big = 16777216.0f;
    printf("%.1f %.1f\n", big + 1.0f, big + 2.0f);
    return 0;
}
