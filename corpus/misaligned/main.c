#include <stdio.h>
int main(void) {
    char buf[16] = { 0 };
    int *p = (int *)(buf + 1);
    printf("storing\n");
    *p = 0x12345678;
    printf("%d\n", *p);
    return 0;
}
