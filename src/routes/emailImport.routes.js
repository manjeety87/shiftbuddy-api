const express = require('express');
const requireAuth = require('../middleware/auth.middleware');
const validate = require('../middleware/validate.middleware');
const { idParams } = require('../validation/common.validation');
const { addressSchema, importStatusSchema } = require('../validation/emailImport.validation');
const { getStatus, createAddress, setStatus } = require('../controllers/emailImport.controller');

// Shifts from email, for the signed-in person: their address and what came in
const router = express.Router();
router.use(requireAuth);

router.get('/', getStatus);
router.post('/address', validate({ body: addressSchema }), createAddress);
router.patch('/:importId', validate({ params: idParams('importId'), body: importStatusSchema }), setStatus);

module.exports = router;
