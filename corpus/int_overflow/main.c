#include <stdio.h>
#include <stdint.h>
int main(void) {
    uint32_t u = 4294967295u;
    u += 2;
    printf("%u\n", u);
    uint8_t b = 250;
    b += 10;
    printf("%d\n", b);
    int32_t big = INT32_MAX;
    uint32_t w = (uint32_t)big + 1u;
    printf("%u %d\n", w, (int32_t)w);
    uint64_t f = 1;
    for (int i = 0; i < 25; i++) f *= 3;
    printf("%llu\n", (unsigned long long)f);
    int16_t s = (int16_t)40000;
    printf("%d\n", s);
    return 0;
}
