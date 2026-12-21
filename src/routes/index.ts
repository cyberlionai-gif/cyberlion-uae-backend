import { Router, type IRouter } from "express";
import contactRouter from "./contact";
import healthRouter from "./health";
import whatsappRouter from "./whatsapp";

const router: IRouter = Router();

router.use(healthRouter);
router.use(contactRouter);
router.use(whatsappRouter);

export default router;
