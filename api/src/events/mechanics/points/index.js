/** The points mechanic (contracts/mechanic-interface.md): daily plays, a weighted draw, rewards by milestone or place. */
import { configSchema, editableAfterStart, emptyConfig, adminForm } from "./config.js";
import { publicView, pageState, onJoin } from "./service.js";
import { computeAwards } from "./awards.js";
import { adminResources, adminTranslations } from "./admin.js";
import router from "./router.js";

export default {
  title: "Очки",
  configSchema,
  editableAfterStart,
  emptyConfig,
  adminForm,
  adminResources,
  adminTranslations,
  onJoin,
  router,
  publicView,
  pageState,
  computeAwards,
};
