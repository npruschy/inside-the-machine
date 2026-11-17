/* stdin/stdout/stderr for picolibc tinystdio, wired to the read/write syscalls.
 * stdout is line-buffered (also flushed when the buffer fills, before reading stdin, and at exit),
 * stderr is unbuffered, stdin is read one byte at a time. */
#include <stdio.h>
#include <stddef.h>

extern long _write(int fd, const void *buf, size_t n);
extern long _read(int fd, void *buf, size_t n);

static char out_buf[256];
static size_t out_len;

static void out_drain(void) {
    size_t off = 0;
    while (off < out_len) {
        long n = _write(1, out_buf + off, out_len - off);
        if (n <= 0) break;
        off += (size_t)n;
    }
    out_len = 0;
}

/* Called by _exit so that output without a trailing newline is not lost. */
void __itm_flush_stdout(void) { out_drain(); }

static int out_putc(char c, FILE *f) {
    (void)f;
    out_buf[out_len++] = c;
    if (c == '\n' || out_len == sizeof out_buf) out_drain();
    return (unsigned char)c;
}

static int out_flush(FILE *f) { (void)f; out_drain(); return 0; }

static int err_putc(char c, FILE *f) {
    (void)f;
    return _write(2, &c, 1) == 1 ? (unsigned char)c : _FDEV_ERR;
}

static int in_getc(FILE *f) {
    (void)f;
    unsigned char c;
    /* As on an interactive terminal (ISO C 7.21.3p3): pending output such as a prompt without '\n'
     * is written before the program waits for input. */
    out_drain();
    return _read(0, &c, 1) == 1 ? c : _FDEV_EOF;
}

static FILE in_file  = FDEV_SETUP_STREAM(NULL, in_getc, NULL, _FDEV_SETUP_READ);
static FILE out_file = FDEV_SETUP_STREAM(out_putc, NULL, out_flush, _FDEV_SETUP_WRITE);
static FILE err_file = FDEV_SETUP_STREAM(err_putc, NULL, NULL, _FDEV_SETUP_WRITE);

FILE *const stdin  = &in_file;
FILE *const stdout = &out_file;
FILE *const stderr = &err_file;
