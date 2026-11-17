#include <stdio.h>
#include <stdint.h>
union word { uint32_t u; uint8_t b[4]; int16_t h[2]; };
struct tagged { int kind; union { int i; char c; } v; };
int main(void) {
    union word w;
    w.u = 0x11223344u;
    printf("%02x %02x %02x %02x\n", w.b[0], w.b[1], w.b[2], w.b[3]);
    printf("%d %d\n", w.h[0], w.h[1]);
    struct tagged t = { 1, { .c = 'x' } };
    printf("%d %c %d\n", t.kind, t.v.c, (int)sizeof(union word));
    return 0;
}
