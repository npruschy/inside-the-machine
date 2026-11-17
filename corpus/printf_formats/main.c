#include <stdio.h>
#include <stdint.h>
int main(void) {
    printf("[%d] [%5d] [%-5d] [%05d] [%+d]\n", 42, 42, 42, 42, 42);
    printf("[%u] [%x] [%X] [%o] [%#x]\n", 3000000000u, 255, 255, 8, 255);
    printf("[%c] [%s] [%10s] [%-10s] [%.3s]\n", 'Z', "text", "right", "left", "truncate");
    printf("[%ld] [%lld] [%llu]\n", 123456L, -9000000000LL, 18000000000000000000ULL);
    printf("[%hd] [%hhd]\n", (short)70000, (signed char)300);
    printf("[%zu] [%%]\n", sizeof(int));
    printf("[%f] [%.2f] [%8.3f] [%e] [%g]\n", 3.14159265, 2.71828, 1.5, 12345.6789, 0.0001234);
    printf("[%d] [%i]\n", INT32_MIN, INT32_MAX);
    printf("[%*d] [%.*f]\n", 6, 7, 2, 9.87654);
    return 0;
}
