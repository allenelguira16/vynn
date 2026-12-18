import type { VynnMiddleware } from "@vynn/server";

const middleware: VynnMiddleware = (context, next) => {
  context.response.status = 202;
  context.response.headers.set("x-vynn-deployment-fixture", "production");
  context.cookies.set("deployment", "verified", { httpOnly: true, path: "/" });
  return next();
};

export default middleware;
