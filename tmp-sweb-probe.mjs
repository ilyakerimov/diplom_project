import net from "node:net";

const host = "pg4.sweb.ru";
const port = 5433;

function once(ms) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const chunks = [];
    const timer = setTimeout(() => finish("timeout"), ms);
    function finish(why) {
      clearTimeout(timer);
      socket.destroy();
      resolve({
        why,
        bytes: Buffer.concat(chunks).length,
        head: Buffer.concat(chunks).subarray(0, 80).toString("hex"),
        text: Buffer.concat(chunks).subarray(0, 180).toString("utf8").replace(/[^\x20-\x7e\u0400-\u04ff]/g, "."),
      });
    }
    socket.on("data", (chunk) => chunks.push(chunk));
    socket.on("error", (error) => finish(error.code || "error"));
    socket.on("connect", () => {
      const packet = Buffer.alloc(8);
      packet.writeInt32BE(8, 0);
      packet.writeInt32BE(80877103, 4);
      socket.write(packet);
    });
    socket.on("end", () => finish("end"));
  });
}

const result = await once(8000);
console.log(JSON.stringify({ host, port, ...result }));
