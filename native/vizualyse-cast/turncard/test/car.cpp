// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Aaqil Razak
/* A stand-in for the car on the real vsomeip (run.sh): the routing manager
 * and the navigation's services, sending a route box with one right turn
 * (event_payload.h is waze-on-cluster's test builder). */
#include <vsomeip/vsomeip.hpp>
#include <thread>
#include <chrono>
#include <set>
#include <cstdlib>
#include <string>
#include "event_payload.h"
#include "route_box.h"
using namespace woc; using namespace woc_test;
int main(){
  /* CAR=other: Assisted Driving View, the cluster's box empty, the turn in another screen's */
  /* CAR=older: the services in other versions than waze-on-cluster knows */
  const bool older=getenv("CAR")&&std::string(getenv("CAR"))=="older"; const uint8_t box=older?4:5, gd=older?6:7;
  const bool other=getenv("CAR")&&std::string(getenv("CAR"))=="other";
  auto rt=vsomeip::runtime::get(); auto a=rt->create_application("car"); if(!a->init()) return 1;
  auto offer=[&](uint16_t s,uint16_t i,uint8_t maj,uint16_t ev,uint16_t g){
    a->offer_event(s,i,ev,std::set<vsomeip::eventgroup_t>{g},vsomeip::event_type_e::ET_FIELD,std::chrono::milliseconds::zero(),false,true,nullptr,vsomeip::reliability_type_e::RT_RELIABLE);
  };
  const bool none=getenv("CAR")&&std::string(getenv("CAR"))=="none";   /* CAR=none: no navigation services */
  if(!none){ offer(0xFB1B,0x80,box,0x8002,2); a->offer_service(0xFB1B,0x80,box,0);
  offer(0xFB1A,0x80,gd,0x8002,2); offer(0xFB1A,0x80,gd,0x8015,0x15); a->offer_service(0xFB1A,0x80,gd,0); }
  offer(0xB51B,1,1,0x8037,1); a->offer_service(0xB51B,1,1,0);
  std::thread t([&]{ std::this_thread::sleep_for(std::chrono::seconds(2));
    auto put=[&](uint16_t s,uint16_t i,uint16_t e,std::vector<uint8_t> b){auto p=rt->create_payload(b); a->notify(s,i,e,p,true);};
    for(;;){ if(!none){ put(0xFB1A,0x80,0x8002,{0,0,0,0}); put(0xFB1A,0x80,0x8015,{0,0,0,1}); } put(0xB51B,1,0x8037,{0,0,0,1,0,(uint8_t)(other?3:2),0,0,0});
      Payload p; p.u32(0).screen(kClusterRouteBox,{other?empty_slot():turn("300",4,"Main Street",5),empty_slot(),empty_slot()}); if(other) p.screen("HUD.RB.Main",{turn("300",4,"Main Street",5),empty_slot()}); if(!none) put(0xFB1B,0x80,0x8002,p.b);
      std::this_thread::sleep_for(std::chrono::seconds(3)); } });
  a->start(); t.join(); }
