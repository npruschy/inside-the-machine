#include <stdio.h>
#include <stdint.h>
static int popcount(uint32_t x) { int c = 0; while (x) { c += x & 1; x >>= 1; } return c; }
static uint32_t rotl(uint32_t x, int k) { return (x << k) | (x >> (32 - k)); }
int main(void) {
    uint32_t v = 0xDEADBEEFu;
    printf("%d %x %x\n", popcount(v), rotl(v, 8), v >> 28);
    printf("%x %x\n", v & 0xFFFF, (v >> 16) | (v << 16));
    int32_t s = -16;
    printf("%d %d\n", s >> 2, (int32_t)((uint32_t)s >> 2));
    uint32_t mask = 0;
    for (int i = 0; i < 32; i += 3) mask |= 1u << i;
    printf("%x\n", mask);
    return 0;
}
