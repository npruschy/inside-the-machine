#include <stdio.h>
#include <string.h>
int main(void) {
    char name[32];
    int age;
    char c;
    if (scanf("%31s %d %c", name, &age, &c) != 3) { printf("parse error\n"); return 1; }
    printf("name=%s age=%d letter=%c\n", name, age, c);
    char line[64];
    getchar();
    if (fgets(line, sizeof line, stdin)) {
        line[strcspn(line, "\n")] = 0;
        printf("line=[%s] len=%d\n", line, (int)strlen(line));
    }
    return 0;
}
