import {test} from "node:test";
import assert from "node:assert/strict";
import {terminalPort} from "../terminal-address.js";

test("only explicit loopback addresses with a complete decimal port become preview suggestions",()=>{
  for (const [text,port] of [
    ["Local: http://localhost:5173/",5173],
    ["127.0.0.1:65535",65535],
    ["(http://127.0.0.1:80/path?value=secret)",80],
    ["  LOCALHOST:3000 http://localhost:8000#token",8000],
  ]) assert.equal(terminalPort(text),port,text);
  for(const text of ["http://example.com:3000","https://localhost:4000","http://127.1:123",
    "http://0.0.0.0:3456","127.0.0.1:0","http://localhost:123456/","localhost:65536",
    "http://localhost:3000@example.org","http://a.localhost:9000","http://localhost:5000.example",
    "https://example.com/?host=localhost:3000","PORT=8080","localhost:37bad","http://localhost:1:2",
    "http://user:password@localhost:3000","http://localhost:01"])
    assert.equal(terminalPort(text),undefined,text);
});
