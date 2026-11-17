#include <stdio.h>
int main(void) {
    volatile int zero = 0;
    volatile int seven = 7;
    printf("%d %d\n", seven / zero, seven % zero);
    volatile unsigned uz = 0;
    printf("%u\n", 100u / uz);
    return 0;
}
