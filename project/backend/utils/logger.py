import logging
import os
import asyncio
from datetime import datetime
from logging.handlers import TimedRotatingFileHandler
from typing import Optional


def _send_to_ws(ws, msg: dict, loop: Optional[asyncio.AbstractEventLoop]):
    """跨线程安全地向WebSocket发送消息"""
    try:
        if loop and loop.is_running():
            loop.call_soon_threadsafe(asyncio.ensure_future, ws.send_json(msg))
        else:
            asyncio.ensure_future(ws.send_json(msg))
    except Exception:
        pass


class WebSocketLogHandler(logging.Handler):
    """将日志推送到WebSocket连接的Handler"""

    def __init__(self):
        super().__init__()
        self._connections = set()
        self._loop: Optional[asyncio.AbstractEventLoop] = None

    def set_loop(self, loop: asyncio.AbstractEventLoop):
        self._loop = loop

    def add_connection(self, ws):
        self._connections.add(ws)

    def remove_connection(self, ws):
        self._connections.discard(ws)

    def emit(self, record):
        msg = {
            "type": "log",
            "level": record.levelname,
            "message": self.format(record),
            "timestamp": datetime.fromtimestamp(record.created).isoformat(),
            "module": record.module,
        }
        for ws in list(self._connections):
            _send_to_ws(ws, msg, self._loop)


class ProgressHandler(logging.Handler):
    """追踪求解进度并推送"""

    def __init__(self):
        super().__init__()
        self._connections = set()
        self._loop: Optional[asyncio.AbstractEventLoop] = None
        self._progress = {
            "phase": "idle",
            "stage": "",
            "percent": 0,
            "costs": {"W1": 0, "W2": 0, "W3": 0, "W4": 0, "total": 0},
            "message": "",
        }

    def set_loop(self, loop: asyncio.AbstractEventLoop):
        self._loop = loop

    def add_connection(self, ws):
        self._connections.add(ws)

    def remove_connection(self, ws):
        self._connections.discard(ws)

    def update_progress(self, **kwargs):
        self._progress.update(kwargs)
        msg = {"type": "progress", **self._progress}
        for ws in list(self._connections):
            _send_to_ws(ws, msg, self._loop)

    def emit(self, record):
        pass


# 全局日志配置
_ws_handler = WebSocketLogHandler()
_progress_handler = ProgressHandler()


def setup_logger(log_dir: str = "logs") -> logging.Logger:
    """初始化日志系统"""
    os.makedirs(log_dir, exist_ok=True)

    logger = logging.getLogger("mts_optimizer")
    logger.setLevel(logging.DEBUG)

    if logger.handlers:
        return logger

    fmt = logging.Formatter(
        "[%(asctime)s] [%(levelname)s] [%(module)s] %(message)s",
        datefmt="%Y-%m-%d %H:%M:%S",
    )

    # 控制台
    console = logging.StreamHandler()
    console.setLevel(logging.INFO)
    console.setFormatter(fmt)
    logger.addHandler(console)

    # 文件（按天滚动）
    file_handler = TimedRotatingFileHandler(
        os.path.join(log_dir, "optimizer.log"),
        when="midnight",
        interval=1,
        backupCount=30,
        encoding="utf-8",
    )
    file_handler.setLevel(logging.DEBUG)
    file_handler.setFormatter(fmt)
    logger.addHandler(file_handler)

    # WebSocket推送
    _ws_handler.setLevel(logging.INFO)
    _ws_handler.setFormatter(fmt)
    logger.addHandler(_ws_handler)

    return logger


def get_logger() -> logging.Logger:
    return logging.getLogger("mts_optimizer")


def get_ws_handler() -> WebSocketLogHandler:
    return _ws_handler


def get_progress_handler() -> ProgressHandler:
    return _progress_handler
