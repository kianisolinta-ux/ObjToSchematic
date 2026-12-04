import { AppContext } from './app_context';
import { LOG_ERROR } from './util/log_util';

AppContext.init();

// Begin draw loop
function render() {
    requestAnimationFrame(render);
    try {
        AppContext.draw();
    } catch (err) {
        LOG_ERROR('Render frame error', err);
    }
}
requestAnimationFrame(render);
