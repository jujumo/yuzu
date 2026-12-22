import logging
from pathlib import Path
from typing import Literal, Optional

import uvicorn
from jsonargparse import CLI
from rich.logging import RichHandler

from .app import create_app

logger = logging.getLogger(__name__)

Level = Literal['debug', 'info', 'warning', 'error']
FILE_FORMAT = '%(asctime)s %(levelname)-8s:%(name)s: %(message)s'


def setup_logging(verbose: str = 'info', log_file: Optional[Path] = None):
    if log_file:
        logging.basicConfig(level=verbose.upper(), filename=log_file, format=FILE_FORMAT)
    else:
        logging.basicConfig(level=verbose.upper(), format='%(name)s: %(message)s', datefmt='[%X]',
                            handlers=[RichHandler(rich_tracebacks=True)])


def serve(data_dir: Path = Path('/data'), static_dir: Optional[Path] = None, downloads_dir: Optional[Path] = None,
          host: str = '0.0.0.0', port: int = 8000, verbose: Level = 'info', log_file: Optional[Path] = None):
    """Serve the encrypted file store, and the webapp if static_dir is given.

    Access is protected by a token that the client derives from the vault password.

    Args:
        data_dir: directory of the encrypted files (vault-key.age and notes/).
        static_dir: directory of the built webapp.
        downloads_dir: directory of the installed applications that the webapp links to (served under /download).
        host: address to listen on.
        port: port to listen on.
        verbose: log level.
        log_file: write logs to this file instead of the console.
    """
    setup_logging(verbose, log_file)
    logger.info('encrypted files in %s', data_dir)
    app = create_app(data_dir, static_dir, downloads_dir)
    uvicorn.run(app, host=host, port=port, log_config=None)


def main():
    CLI(serve)


if __name__ == '__main__':
    main()
