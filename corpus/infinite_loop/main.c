#include <stdio.h>
int main(void) {
    volatile int n = 0;
    printf("looping\n");
    for (;;) n++;
    return 0;
}
