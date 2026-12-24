import { expect, it } from "vitest";
import { javaHttpsPort } from "./server-fixture.js";

it("uses the confirmed HTTPS binding, including split output, and never carries a stopped server's port forward",()=>{
  const first=javaHttpsPort();
  const log=(text:string)=>first.read("stdout",Buffer.from(text,"utf8"));
  log("Tomcat initialized with port 50267 (https)\nTomcat started on port 8123 (http)\n");
  expect(first.port).toBeUndefined();
  log("Tomcat started on port 503");
  first.read("stderr",Buffer.from("unrelated diagnostics\n"));
  expect(first.port).toBeUndefined();
  log("21 (https) with context path '/'\r\n");
  expect(first.port).toBe(50321);
  const restarted=javaHttpsPort();
  log("Tomcat started on port 50123 (https)\n");
  expect(restarted.port).toBeUndefined();
  restarted.read("stderr",Buffer.from("Tomcat started on port 51002 (https)\n"));
  expect(restarted.port).toBe(51002);
  expect(first.port).toBe(50321);
});
it("ignores port zero and invalid bindings",()=>{
  const binding=javaHttpsPort();
  binding.read("stdout",Buffer.from("Tomcat started on port 0 (https)\nTomcat started on port 70000 (https)\n"));
  expect(binding.port).toBeUndefined();
  binding.read("stdout",Buffer.from("Tomcat started on port 1 (https)\n"));
  expect(binding.port).toBe(1);
});
