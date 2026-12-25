// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Aaqil Razak
/* The phone's own route guidance from hook111 0.1.7: iAP2 messages as the
 * phone sent them (0x5201 RouteGuidanceUpdate, 0x5202 its manoeuvres), one a
 * datagram, turned into the datagrams waze-on-cluster's PhoneGuidance reads
 * (woc/guidance_hook.h), which makes the card's manoeuvres of them.
 *
 * A message: 40 40, u16 its length, u16 its id, then parameters, each a u16
 * length (its own 4 bytes in it), a u16 id and its value, big-endian; text
 * ends in a NUL. Anything laid out otherwise is refused whole. */
#ifndef CAST_IAP_GUIDANCE_H
#define CAST_IAP_GUIDANCE_H

#include <stddef.h>
#include <stdint.h>

#include <cstdio>
#include <string>
#include <vector>

namespace cast {

struct IapMessage {
    std::vector<uint8_t> woc;   /* for PhoneGuidance::on_datagram */
    bool update = false;        /* 0x5201 */
    int64_t remaining = -1;     /* an update's seconds to the destination, -1 not in it */
};

namespace iap {

struct Param { uint16_t id; const uint8_t *p; size_t n; };

inline uint64_t be(const uint8_t *p, size_t n) { uint64_t v = 0; for (size_t i = 0; i < n; i++) v = v << 8 | p[i]; return v; }
/* a number of n bytes, false when it is of another size */
inline bool num(const Param &a, size_t n, uint64_t *v) { if (a.n != n) return false; *v = be(a.p, n); return true; }
/* text up to its NUL, at most 255 bytes, cut at a character */
inline std::string text(const Param &a)
{
    size_t n = 0;
    while (n < a.n && a.p[n]) n++;
    if (n > 255) {
        n = 255;
        while (n && (a.p[n] & 0xC0) == 0x80) n--;
    }
    return std::string(reinterpret_cast<const char *>(a.p), n);
}
inline void u16s(const Param &a, size_t max, std::vector<uint16_t> *out)
{
    for (size_t i = 0; i + 2 <= a.n && out->size() < max; i += 2) out->push_back((uint16_t)be(a.p + i, 2));
}
struct Writer {
    std::vector<uint8_t> b;
    explicit Writer(uint8_t kind) : b{'W', 'O', 'C', 'G', 1, kind, 0, 0} {}
    Writer &le(uint64_t v, size_t n) { for (size_t i = 0; i < n; i++) b.push_back((uint8_t)(v >> (8 * i))); return *this; }
    Writer &str(const std::string &s) { le(s.size(), 2); b.insert(b.end(), s.begin(), s.end()); return *this; }
};

}  // namespace iap

inline bool iap_message(const uint8_t *p, size_t n, IapMessage *out)
{
    using namespace iap;
    if (!p || n < 6 || p[0] != 0x40 || p[1] != 0x40 || be(p + 2, 2) != n) return false;
    const unsigned id = (unsigned)be(p + 4, 2);
    if (id != 0x5201 && id != 0x5202) return false;
    std::vector<Param> ps;
    for (size_t i = 6; i < n;) {
        if (n - i < 4) return false;
        const size_t l = (size_t)be(p + i, 2);
        if (l < 4 || l > n - i) return false;
        ps.push_back(Param{(uint16_t)be(p + i + 2, 2), p + i + 4, l - 4});
        i += l;
    }
    *out = IapMessage();
    uint16_t f = 0;
    uint64_t v;
    if (id == 0x5201) {
        uint64_t state = 0, mstate = 0, dist = 0, units = 0, count = 0;
        std::string shown, road;
        std::vector<uint16_t> list;
        for (const Param &a : ps) {
            switch (a.id) {
            case 0x01: if (num(a, 1, &state)) f |= 1; break;
            case 0x02: if (num(a, 1, &mstate)) f |= 2; break;
            case 0x03: road = text(a); f |= 32; break;
            case 0x06: if (num(a, 8, &v) && v < 7 * 86400) out->remaining = (int64_t)v; break;
            case 0x0A: if (num(a, 4, &dist)) f |= 4; break;
            case 0x0B: shown = text(a); f |= 8; break;
            case 0x0C: if (num(a, 1, &units)) f |= 16; break;
            case 0x0D: u16s(a, 64, &list); f |= 128; break;   /* one array, or one parameter each */
            case 0x0E: if (num(a, 2, &count)) f |= 64; break;
            default: break;
            }
        }
        Writer w(1);
        w.le(f, 2).le(state, 1).le(mstate, 1).le(dist, 4).le(units, 1).le(count, 2).str(shown).str(road).le(list.size(), 2);
        for (uint16_t x : list) w.le(x, 2);
        out->woc = w.b;
        out->update = true;
        return true;
    }
    uint64_t index = 0, type = 0, side = 0, junction = 0, angle = 0, dist = 0, units = 0;
    bool has_index = false;
    std::string shown, road, what;
    std::vector<uint16_t> angles;
    for (const Param &a : ps) {
        switch (a.id) {
        case 0x01: has_index = num(a, 2, &index); break;
        case 0x02: what = text(a); f |= 4; break;
        case 0x03: if (num(a, 1, &type)) f |= 1; break;
        case 0x04: road = text(a); f |= 2; break;
        case 0x05: if (num(a, 4, &dist)) f |= 8; break;
        case 0x06: shown = text(a); f |= 16; break;
        case 0x07: if (num(a, 1, &units)) f |= 32; break;
        case 0x08: if (num(a, 1, &side)) f |= 64; break;
        case 0x09: if (num(a, 1, &junction)) f |= 128; break;
        case 0x0A: u16s(a, 16, &angles); break;
        case 0x0B: if (num(a, 2, &angle)) f |= 256; break;
        default: break;
        }
    }
    if (!has_index) return false;
    Writer w(2);
    w.le(f, 2).le(index, 2).le(type, 1).le(side, 1).le(junction, 1).le(angle, 2).le(dist, 4).le(units, 1).str(shown).str(road).str(what).le(angles.size(), 1);
    for (uint16_t x : angles) w.le(x, 2);
    out->woc = w.b;
    return true;
}

/* The arrival time and the time left as the card shows them: from the car's
 * clock (seconds of the day, -1 not known) and the phone's time left. */
inline std::string time_left(int64_t s)
{
    if (s <= 0) return "";
    const unsigned m = (unsigned)((s + 30) / 60 > 0 ? (s + 30) / 60 : 1);
    char b[24];
    if (m < 60) std::snprintf(b, sizeof b, "%u min", m);
    else std::snprintf(b, sizeof b, "%u h %02u", m / 60, m % 60);
    return b;
}

}  // namespace cast

#endif
