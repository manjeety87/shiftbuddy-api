/**
 * A signal that aborts when the person leaves before the answer (Stop on a scan, a closed
 * tab). `res`, not `req`: a request "closes" as soon as its body has been read.
 */
const clientGone = (res) => {
    const controller = new AbortController();
    res.on('close', () => {
        if (!res.writableFinished) controller.abort();
    });
    return controller.signal;
};

module.exports = { clientGone };
