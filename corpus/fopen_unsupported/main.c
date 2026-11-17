#include <stdio.h>
int main(void) {
    FILE *f = fopen("data.txt", "r");
    printf("%s\n", f ? "opened" : "failed");
    return 0;
}
