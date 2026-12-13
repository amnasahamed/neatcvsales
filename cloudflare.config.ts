import {bindings,defineConfig,triggers} from "cf/config"
import * as entrypoint from "./worker.js" with {type:"cf-worker"}
export default defineConfig({
 worker:{
  name:"neatcv-monitor",compatibilityDate:"2026-06-01",entrypoint,
  env:{DB:bindings.d1({name:"neatcv-monitor"}),MEDIA:bindings.r2({name:"neatcv-private"})},
  triggers:[triggers.scheduled({schedule:"*/10 * * * *"})]
 }
})
