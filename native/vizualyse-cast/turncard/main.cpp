// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Aaqil Razak
/* cast-turncard: Cast to cluster's turn card source.
 *
 * The BMW navigation's next manoeuvre (its route box, which every CarPlay
 * navigation app that sends guidance fills, Waze included), read over SOME/IP
 * and drawn as waze-on-cluster's turn card. The reading and the drawing are
 * Robert Nisipeanu's, from idrive-apps (native/waze-on-cluster/src, woc/ here,
 * GPL-3.0-or-later, at the commit woc/VERSION names); this file only runs
 * them and hands the pictures to Cast's server.js on stdout.
 *
 *   cast-turncard [--full]       (compact, one line, by default)
 *   cast-turncard [--full] --example <kind> <distance> <road> [<arrival> <remaining>]
 *                                one card for that manoeuvre (turn_card.h's kind
 *                                names), then it ends: no vsomeip, no user change
 *
 * Started as root by Cast, it drops to the HMI's user (hmi_5000, groups
 * its own from /etc/group, mgu_someip, mgu_ufipc, tm_oap_app), whose vsomeip security policy allows
 * reading the navigation's services, as waze-on-cluster's service does.
 *
 * stdout, binary, one message after another:
 *   "ready\n"                         the link started (vsomeip loaded)
 *   "error <why>\n"                   it did not; the process then ends (2)
 *   "card <compact> <w> <h>\n" + w*h*4 bytes of straight-alpha RGBA
 *                                     the card for a new manoeuvre
 *   "none\n"                          no manoeuvre: no card
 *   "state <guiding> <provider> <nav_view> <hook> <screens>\n"
 *                                     every 5 s and on a change: the
 *                                     navigation guides (1, 0, -1 not known),
 *                                     who guides (0 none, 1 CarPlay, 2 Android
 *                                     Auto, -1), the cluster's navigation view
 *                                     (0 off, 1 route preview, 2 map view,
 *                                     3 assisted driving view, -1), and how
 *                                     many screens' route boxes have come
 * stderr: the log. stdin closed (Cast gone): it ends. */
#include <errno.h>
#include <fcntl.h>
#include <grp.h>
#include <poll.h>
#include <pwd.h>
#include <signal.h>
#include <stdio.h>
#include <string.h>
#include <sys/types.h>
#include <time.h>
#include <unistd.h>

#include <algorithm>
#include <string>
#include <vector>

#include "guidance_link.h"
#include "log.h"
#include "turn_card.h"

using namespace woc;

namespace {

/* Where the messages go: Cast's pipe. stdout itself is turned to stderr
 * (own_stdout), since vsomeip can log to it (its console logging, as the
 * unit's /etc/vsomeip says) and would garble them. */
int g_out = 1;
bool own_stdout()
{
    g_out = fcntl(1, F_DUPFD_CLOEXEC, 3);
    return g_out >= 0 && dup2(2, 1) == 1;
}

/* Everything to Cast, whole; false once it has gone. */
bool write_all(const void *p, size_t n)
{
    const char *b = static_cast<const char *>(p);
    while (n) {
        const ssize_t k = write(g_out, b, n);
        if (k < 0 && errno == EINTR)
            continue;
        if (k <= 0)
            return false;
        b += k;
        n -= (size_t)k;
    }
    return true;
}
bool line(const std::string &s) { return write_all(s.data(), s.size()); }

/* Root drops to the HMI's user and its groups; any other user stays. */
bool drop_privileges(std::string *err)
{
    if (geteuid() != 0)
        return true;
    const struct passwd *pw = getpwnam("hmi_5000");
    if (!pw) {
        *err = "no user hmi_5000";
        return false;
    }
    /* The user's own groups from /etc/group first, as systemd's User= does:
     * mgu_someip among them, the vsomeip routing manager's. Without it the
     * application starts and never reaches the routing manager: no service,
     * no manoeuvre (0.4.5-0.4.6). */
    int count = 64;
    std::vector<gid_t> groups((size_t)count);
    if (getgrouplist(pw->pw_name, pw->pw_gid, groups.data(), &count) < 0) {
        groups.resize((size_t)count);
        getgrouplist(pw->pw_name, pw->pw_gid, groups.data(), &count);
    }
    groups.resize((size_t)count);
    for (const char *name : {"mgu_someip", "mgu_ufipc", "tm_oap_app"}) {
        const struct group *g = getgrnam(name);
        if (g && std::find(groups.begin(), groups.end(), g->gr_gid) != groups.end())
            continue;
        if (g)
            groups.push_back(g->gr_gid);
        else
            log_warn("turncard: no group %s", name);
    }
    if (setgroups(groups.size(), groups.data()) != 0 || setgid(pw->pw_gid) != 0 || setuid(pw->pw_uid) != 0) {
        *err = std::string("dropping to hmi_5000 failed: ") + strerror(errno);
        return false;
    }
    if (setuid(0) == 0) {
        *err = "still able to become root after dropping to hmi_5000";
        return false;
    }
    return true;
}

int64_t now_ms()
{
    struct timespec t;
    clock_gettime(CLOCK_MONOTONIC, &t);
    return (int64_t)t.tv_sec * 1000 + t.tv_nsec / 1000000;
}

}  // namespace

int main(int argc, char **argv)
{
    bool compact = true;
    int example = 0;
    for (int i = 1; i < argc; i++) {
        if (!strcmp(argv[i], "--full"))
            compact = false;
        else if (!strcmp(argv[i], "--compact"))
            compact = true;
        else if (!strcmp(argv[i], "--example") && argc - i - 1 >= 3) {
            example = i + 1;
            break;
        } else {
            fprintf(stderr, "usage: cast-turncard [--full|--compact] [--example <kind> <distance> <road> [<arrival> <remaining>]]\n");
            return 64;
        }
    }
    signal(SIGPIPE, SIG_IGN);
    if (!own_stdout()) {
        fprintf(stderr, "cast-turncard: stdout: %s\n", strerror(errno));
        return 1;
    }
    std::vector<uint8_t> rgba;
    if (example) {
        Maneuver m;
        if (!maneuver_kind(argv[example], &m.kind)) {
            fprintf(stderr, "cast-turncard: no manoeuvre kind %s\n", argv[example]);
            return 64;
        }
        m.distance = argv[example + 1];
        m.road = argv[example + 2];
        if (example + 4 < argc) {
            m.arrival = argv[example + 3];
            m.remaining = argv[example + 4];
        }
        render_turn_card(m, &rgba, compact);
        const unsigned w = kTurnCardW, h = compact ? kTurnCardCompactH : kTurnCardH;
        if (rgba.size() != (size_t)w * h * 4)
            return 1;
        return line("card " + std::to_string(compact ? 1 : 0) + " " + std::to_string(w) + " " + std::to_string(h) + "\n") &&
                       write_all(rgba.data(), rgba.size())
                   ? 0
                   : 1;
    }
    std::string err;
    if (!drop_privileges(&err)) {
        line("error " + err + "\n");
        return 2;
    }
    GuidanceLink link;   /* no hook socket: the route box only */
    if (!link.start(&err)) {
        line("error " + err + "\n");
        return 2;
    }
    if (!line("ready\n"))
        return 0;
    fcntl(0, F_SETFL, fcntl(0, F_GETFL) | O_NONBLOCK);
    std::string last_state;
    int64_t state_at = -1;
    for (;;) {
        struct pollfd p[2] = {{link.fd(), POLLIN, 0}, {0, POLLIN, 0}};
        const int n = poll(p, 2, 250);
        if (n < 0 && errno != EINTR)
            break;
        if (p[1].revents & (POLLIN | POLLHUP | POLLERR)) {
            char b[256];
            const ssize_t k = read(0, b, sizeof b);
            if (k == 0 || (k < 0 && errno != EAGAIN && errno != EINTR))
                break;   /* Cast has gone */
        }
        Maneuver m;
        if (link.take(&m)) {   /* each pass: it also subscribes once due */
            if (m.kind == Maneuver::None) {
                if (!line("none\n"))
                    break;
            } else {
                render_turn_card(m, &rgba, compact);
                const unsigned w = kTurnCardW, h = compact ? kTurnCardCompactH : kTurnCardH;
                if (rgba.size() != (size_t)w * h * 4)
                    continue;
                if (!line("card " + std::to_string(compact ? 1 : 0) + " " + std::to_string(w) + " " + std::to_string(h) + "\n") ||
                    !write_all(rgba.data(), rgba.size()))
                    break;
            }
        }
        const std::string state = "state " + std::to_string(link.guiding()) + " " + std::to_string(link.provider()) + " " +
                                  std::to_string(link.nav_view()) + " " + (link.on_hook() ? "1" : "0") + " " + std::to_string(link.screens()) + "\n";
        const int64_t now = now_ms();
        if (state != last_state || state_at < 0 || now - state_at >= 5000) {
            if (!line(state))
                break;
            last_state = state;
            state_at = now;
        }
    }
    link.stop();
    return 0;
}
