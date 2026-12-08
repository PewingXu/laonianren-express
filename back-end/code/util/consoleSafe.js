/**
 * 终端输出安全层（Terminal output ASCII safety）
 *
 * 背景：系统会部署到非中文 Windows 笔记本上。这些机器的控制台代码页通常不是 UTF-8，
 * 向控制台写入中文字符会出现乱码，个别环境甚至会阻塞输出（终端一直等不到内容）。
 *
 * 做法：拦截 console 的 log/info/warn/error/debug，把参数里的非 ASCII 字符转义成
 * \uXXXX 形式后再写终端。只影响控制台输出，不影响：
 *   - 界面文字（前端仍然是全中文）
 *   - 写入文件/数据库的内容
 *   - Python 子进程 stdout 里的 JSON 协议数据（由编码环境变量保证 UTF-8）
 *
 * 使用：在任何其他模块之前 require 本文件（见 index.js / serialServer.js 顶部）。
 */

const NON_ASCII = /[^\x09\x0A\x0D\x20-\x7E]/g;

function asciiSafe(value) {
  if (typeof value === 'string') {
    return value.replace(NON_ASCII, (ch) => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'));
  }
  if (value instanceof Error) {
    const cloned = new Error(asciiSafe(String(value.message || '')));
    cloned.name = value.name;
    cloned.stack = asciiSafe(String(value.stack || ''));
    return cloned;
  }
  return value;
}

let installed = false;

function wrapStream(stream) {
  if (!stream || typeof stream.write !== 'function') return;
  const original = stream.write.bind(stream);
  stream.write = function write(chunk, encoding, callback) {
    if (typeof chunk === 'string') chunk = asciiSafe(chunk);
    return original(chunk, encoding, callback);
  };
}

function installConsoleAsciiSafety() {
  if (installed) return;
  installed = true;
  ['log', 'info', 'warn', 'error', 'debug'].forEach((method) => {
    if (typeof console[method] !== 'function') return;
    const original = console[method].bind(console);
    console[method] = (...args) => original(...args.map(asciiSafe));
  });
  // 兜底：有些代码直接写 process.stdout/stderr，绕过 console
  wrapStream(process.stdout);
  wrapStream(process.stderr);
}

module.exports = { asciiSafe, installConsoleAsciiSafety };
