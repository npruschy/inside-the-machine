#include <stdio.h>
int main(void) {
    printf("trying to run another program\n");
    register long a0 __asm__("a0") = 0;
    register long a1 __asm__("a1") = 0;
    register long a2 __asm__("a2") = 0;
    register long a7 __asm__("a7") = 221; /* execve */
    __asm__ volatile("ecall" : "+r"(a0) : "r"(a1), "r"(a2), "r"(a7) : "memory");
    printf("unreachable\n");
    return 0;
}
