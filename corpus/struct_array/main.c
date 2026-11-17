#include <stdio.h>
struct item { int id; int qty; int price; };
int main(void) {
    struct item items[] = { {1, 3, 250}, {2, 10, 15}, {3, 1, 9999}, {4, 7, 100} };
    int n = (int)(sizeof(items) / sizeof(items[0]));
    int total = 0, best = 0;
    for (int i = 0; i < n; i++) {
        int v = items[i].qty * items[i].price;
        total += v;
        if (v > items[best].qty * items[best].price) best = i;
        printf("item %d: %d\n", items[i].id, v);
    }
    printf("total=%d best=%d\n", total, items[best].id);
    return 0;
}
