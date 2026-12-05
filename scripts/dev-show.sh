#!/bin/bash
# Development aid: ask the running app (through its local bridge) to open a page.
node -e '
const net=require("net");const c=net.connect(process.argv[1]);
c.on("data",()=>c.end());
c.write(JSON.stringify({id:1,type:"open",page:process.argv[2]})+"\n");' "$HOME/Library/Application Support/petverse/bridge.sock" "$1"
