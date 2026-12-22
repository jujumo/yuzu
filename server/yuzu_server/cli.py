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


def serve(data_dir: Path = Path('/data'), static_dir: Optional[Path] = None, host: str = '0.0.0.0',
          port: int = 8000, verbose: Level = 'info', log_file: Optional[Path] = None):
    """Sert le dépôt de fichiers chiffrés, et la webapp si static_dir est donné.

    L'accès est protégé par un jeton que le client dérive du mot de passe du coffre.

    Args:
        data_dir: dossier des fichiers chiffrés (identity.age et notes/).
        static_dir: dossier de la webapp compilée.
        host: adresse d'écoute.
        port: port d'écoute.
        verbose: niveau de log.
        log_file: écrire les logs dans ce fichier plutôt que sur la console.
    """
    setup_logging(verbose, log_file)
    logger.info('fichiers chiffrés dans %s', data_dir)
    app = create_app(data_dir, static_dir)
    uvicorn.run(app, host=host, port=port, log_config=None)


def main():
    CLI(serve)


if __name__ == '__main__':
    main()
