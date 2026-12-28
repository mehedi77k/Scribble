import {defineConfig} from "@playwright/test";
export default defineConfig({
 testDir:"./tests/release",workers:1,timeout:120000,
 use:{baseURL:"http://127.0.0.1:4291",browserName:"chromium"},
 webServer:{command:"npm run preview",url:"http://127.0.0.1:4291/workspace.html",reuseExistingServer:true}
});
