// SPDX-License-Identifier: GPL-3.0-or-later
/* The route guidance tap (hook111.c guide_tap) through the wrapped command
 * call, with the library's functions it uses put at their addresses in a
 * mapping of ours: no BMW or Cinemo code. A "plist" here is the bytes the
 * test gives as params.
 *   guide_test               the checks
 *   guide_test send <sock>   a route as the phone sends it (the tool's test) */
#include "../src/hook111.c"
#include "../src/annexb.c"
#include <assert.h>
#include <stdarg.h>
#include <sys/stat.h>
struct blob { size_t n; const unsigned char *p; };
static struct blob *cur; static int serialized, released, passed; static CF last_params;
static CF t_str(void *a, const char *s, long n, unsigned e, int x) { (void)a; (void)n; (void)e; (void)x; return strdup(s); }
static char t_equal(CF a, CF b) { return strcmp(a, b) == 0; }
static CF t_dict(void *a, long n, void *k, void *v) { (void)a; (void)n; (void)k; (void)v; return malloc(1); }
static void t_set(CF d, CF k, CF v) { (void)d; if (k == K_PARAMS) cur = v; }
static void t_release(CF o) { released++; free(o); }
static void *t_write(CF d, size_t *n, int *e) { (void)d; (void)e; serialized++; void *b = malloc(cur->n + 1); memcpy(b, cur->p, cur->n); *n = cur->n; return b; }
static int t_control(void *s, int f, CF c, CF q, CF p, CF *r) { (void)s; (void)f; (void)c; (void)q; (void)r; passed++; last_params = p; return 42; }
static void put(uintptr_t a, void *fn) { unsigned char *p = AT(a); p[0] = 0x48; p[1] = 0xb8; memcpy(p + 2, &fn, 8); p[10] = 0xff; p[11] = 0xe0; }
static size_t tlv(unsigned char *o, int id, const void *v, size_t n) { o[0] = (n + 4) >> 8; o[1] = n + 4; o[2] = id >> 8; o[3] = id; memcpy(o + 4, v, n); return n + 4; }
static size_t msg(unsigned char *o, int id, const unsigned char *b, size_t n) { size_t l = n + 6; o[0] = o[1] = 0x40; o[2] = l >> 8; o[3] = l; o[4] = id >> 8; o[5] = id; memcpy(o + 6, b, n); return l; }
static size_t update(unsigned char *o, int state, const char *dist, int units, int first) {
    unsigned char b[512]; size_t n = 0; unsigned char c;
    n += tlv(b + n, 0, "\0\1", 2); c = state; n += tlv(b + n, 1, &c, 1); c = 1; n += tlv(b + n, 2, &c, 1);
    n += tlv(b + n, 3, "Elm Avenue", 11); n += tlv(b + n, 6, "\0\0\0\0\0\0\2\xd0", 8);   /* 720 s left */
    n += tlv(b + n, 0xa, "\0\0\1\x90", 4); n += tlv(b + n, 0xb, dist, strlen(dist) + 1); c = units; n += tlv(b + n, 0xc, &c, 1);
    unsigned char l[4] = { 0, first, 0, first + 1 }; n += tlv(b + n, 0xd, l, 4);
    return msg(o, 0x5201, b, n);
}
static size_t turn(unsigned char *o, int index, int type, const char *road) {
    unsigned char b[512]; size_t n = 0; unsigned char c;
    n += tlv(b + n, 0, "\0\1", 2); unsigned char ix[2] = { 0, index }; n += tlv(b + n, 1, ix, 2);
    n += tlv(b + n, 2, "Turn right onto Main Street", 28); c = type; n += tlv(b + n, 3, &c, 1); n += tlv(b + n, 4, road, strlen(road) + 1);
    n += tlv(b + n, 6, "0.5", 4); c = 1; n += tlv(b + n, 7, &c, 1); c = 0; n += tlv(b + n, 8, &c, 1); n += tlv(b + n, 9, &c, 1);
    return msg(o, 0x5202, b, n);
}
static int say(const char *cmd, const unsigned char *b, size_t n) { struct blob x = { n, b }; char c[32]; strcpy(c, cmd); CF r = NULL; int rc = my_control(NULL, 0, c, NULL, &x, &r); assert(last_params == &x); return rc; }
static int bad; static void ok(const char *n, int c) { printf("%s %s\n", c ? "ok  " : "FAIL", n); bad += !c; }
int main(int argc, char **argv) {
    char *m = mmap(NULL, 0x400000, PROT_READ | PROT_WRITE | PROT_EXEC, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0); assert(m != MAP_FAILED);
    base = (uintptr_t)m;
    put(0x1345f0, t_str); put(0x1357c0, t_equal); put(0x134280, t_dict); put(0x136a90, t_set); put(0x1356d0, t_release); put(0x139750, t_write);
    orig_control = t_control;
    unsigned char b[2048], w[4096]; size_t n;
    if (argc > 2 && !strcmp(argv[1], "send")) {
        hook111_guide_socket(argv[2]);
        for (int k = 0; k < 6; k++) {
            n = turn(b, 7, 2, "Main Street"); say("iAPSendMessage", b, n); n = turn(b, 8, 1, "Oak Road"); say("iAPSendMessage", b, n);
            n = update(b, 1, k < 3 ? "0.3" : "500", k < 3 ? 1 : 4, 7); say("iAPSendMessage", b, n); usleep(300000);
        }
        n = update(b, 0, "", 1, 7); say("iAPSendMessage", b, n);
        printf("sent %d errno %d\n", hook111_stats.guide_sent, hook111_stats.guide_errno); return 0;
    }
    char path[64]; snprintf(path, sizeof path, "/tmp/guide.%d", (int)getpid()); hook111_guide_socket(path);
    n = update(b, 1, "0.3", 1, 7);
    ok("no listener: nothing written out, the command passed on, its result returned", say("iAPSendMessage", b, n) == 42 && serialized == 0 && passed == 1 && hook111_stats.iap_seen == 1);
    int fd = socket(AF_UNIX, SOCK_DGRAM | SOCK_NONBLOCK, 0); struct sockaddr_un a = { .sun_family = AF_UNIX }; strcpy(a.sun_path, path); assert(bind(fd, (void *)&a, sizeof a) == 0);
    memset(w, 0x40, 11); memcpy(w + 11, b, n); size_t t = turn(w + 11 + n, 7, 2, "Main Street"); memset(w + 11 + n + t, 0x52, 9);
    say("iAPSendMessage", w, 11 + n + t + 9);
    unsigned char r[4096]; ssize_t g = recv(fd, r, sizeof r, 0);
    ok("an update inside a plist: the message, whole", g == (ssize_t)n && !memcmp(r, b, n));
    g = recv(fd, r, sizeof r, 0); ok("... the manoeuvre after it in the same command, its own datagram", g == (ssize_t)t && !memcmp(r, w + 11 + n, t));
    ok("... nothing else", recv(fd, r, sizeof r, 0) < 0);
    n = msg(b, 0x5001, (const unsigned char *)"a song", 6); say("iAPSendMessage", b, n); n = msg(b, 0x5204, (const unsigned char *)"lanes!", 6); say("iAPSendMessage", b, n);
    ok("any other message stays (now playing, lanes)", recv(fd, r, sizeof r, 0) < 0);
    int s0 = serialized; n = update(b, 1, "0.3", 1, 7); say("updateFeedback", b, n); ok("another command: not looked at", serialized == s0 && recv(fd, r, sizeof r, 0) < 0);
    say("iAPSendMessage", b, n - 1); ok("a message cut short: not sent", recv(fd, r, sizeof r, 0) < 0);
    say("iAPSendMessage", b, 0); say("iAPSendMessage", b, 5); say("iAPSendMessage", NULL, 0);
    for (int k = 0; k < 200000; k++) { size_t z = (size_t)(rand() % 300); for (size_t i = 0; i < z; i++) w[i] = rand() % 3 ? (rand() % 2 ? 0x40 : 0x52) : rand() % 4; guide_scan(w, z); while (recv(fd, r, sizeof r, 0) > 0) ; }
    ok("200000 random inputs: no fault", 1);
    struct timespec t0, t1; clock_gettime(CLOCK_MONOTONIC, &t0); for (int k = 0; k < 2000; k++) say("iAPSendMessage", b, n); clock_gettime(CLOCK_MONOTONIC, &t1);
    double us = ((t1.tv_sec - t0.tv_sec) * 1e9 + t1.tv_nsec - t0.tv_nsec) / 2e6;
    ok("a listener that stopped reading: dropped, never waited for", hook111_stats.guide_errno == EAGAIN && us < 1000); printf("     %.1f us a command\n", us);
    ok("every command passed on", passed > 2000); close(fd); unlink(path);
    printf(bad ? "%d FAILED\n" : "all guidance tap tests passed\n", bad); return bad != 0;
}
