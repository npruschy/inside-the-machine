/* Linux-RISC-V syscall numbers: read 63, write 64, exit 93, brk 214. */
#include <stddef.h>
#include <stdint.h>
#include <errno.h>

static inline long sys3(long n, long a, long b, long c) {
    register long a7 __asm__("a7") = n;
    register long a0 __asm__("a0") = a;
    register long a1 __asm__("a1") = b;
    register long a2 __asm__("a2") = c;
    __asm__ volatile("ecall" : "+r"(a0) : "r"(a7), "r"(a1), "r"(a2) : "memory");
    return a0;
}

long _write(int fd, const void *buf, size_t n) { return sys3(64, fd, (long)buf, (long)n); }
long _read(int fd, void *buf, size_t n)        { return sys3(63, fd, (long)buf, (long)n); }
extern void __itm_flush_stdout(void);

void _exit(int code) { __itm_flush_stdout(); sys3(93, code, 0, 0); for (;;) {} }

extern char __heap_start;
static char *brk_cur;

/* sbrk on top of brk (214): the kernel returns the new break, or the old one on failure. */
void *sbrk(ptrdiff_t inc) {
    if (!brk_cur) brk_cur = (char *)sys3(214, 0, 0, 0);
    if (inc == 0) return brk_cur;
    char *want = brk_cur + inc;
    char *got = (char *)sys3(214, (long)want, 0, 0);
    if (got != want) { errno = ENOMEM; return (void *)-1; }
    char *old = brk_cur;
    brk_cur = got;
    return old;
}
