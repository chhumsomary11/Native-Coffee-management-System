---
title: Coffee Management API
emoji: ☕
colorFrom: gray
colorTo: green
sdk: docker
app_port: 7860
pinned: false
---

# Coffee Management API

All nine CoffeeManagement services in one container. Only the API gateway is
public (port 7860); the other eight listen on localhost.

See `hf-space/` in the source repository for the Dockerfile, the process
supervisor (`start.js`) and `deploy.sh`.
