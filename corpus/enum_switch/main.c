#include <stdio.h>
enum color { RED, GREEN = 5, BLUE, ALPHA = 20 };
static const char *name(enum color c) {
    switch (c) {
        case RED: return "red";
        case GREEN: return "green";
        case BLUE: return "blue";
        default: return "other";
    }
}
int main(void) {
    enum color all[] = { RED, GREEN, BLUE, ALPHA };
    for (int i = 0; i < 4; i++) printf("%d=%s ", all[i], name(all[i]));
    printf("\n");
    int day = 3, r = 0;
    switch (day) { case 1: r += 1; case 3: r += 3; case 4: r += 4; break; case 5: r += 5; }
    printf("fallthrough=%d\n", r);
    return 0;
}
