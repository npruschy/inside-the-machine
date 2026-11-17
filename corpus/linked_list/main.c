#include <stdio.h>
#include <stdlib.h>
struct node { int value; struct node *next; };
static struct node *push(struct node *head, int v) {
    struct node *n = malloc(sizeof *n);
    n->value = v; n->next = head;
    return n;
}
static struct node *reverse(struct node *head) {
    struct node *prev = NULL;
    while (head) { struct node *nx = head->next; head->next = prev; prev = head; head = nx; }
    return prev;
}
int main(void) {
    struct node *list = NULL;
    for (int i = 1; i <= 8; i++) list = push(list, i * i);
    for (struct node *n = list; n; n = n->next) printf("%d ", n->value);
    printf("\n");
    list = reverse(list);
    int sum = 0;
    for (struct node *n = list; n; n = n->next) { printf("%d ", n->value); sum += n->value; }
    printf("\nsum=%d\n", sum);
    while (list) { struct node *nx = list->next; free(list); list = nx; }
    return 0;
}
