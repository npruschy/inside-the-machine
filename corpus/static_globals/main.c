#include <stdio.h>
int counter = 100;
static int hidden = 7;
const char *greeting = "global";
int table[4] = { 1, 2, 3, 4 };
static int next_id(void) { static int id = 0; return ++id; }
int main(void) {
    for (int i = 0; i < 3; i++) printf("%d ", next_id());
    counter += hidden;
    table[2] *= counter;
    printf("\n%d %s %d %d\n", counter, greeting, table[2], table[3]);
    return 0;
}
