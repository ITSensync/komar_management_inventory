const express = require('express');
const productController = require('../controllers/productController');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();

const admin = [requireAuth, requireRole('admin')];

router.get('/products', ...admin, productController.listProducts);
router.post('/products', ...admin, productController.createProduct);
router.get('/products/:id', ...admin, productController.getProduct);
router.put('/products/:id', ...admin, productController.updateProduct);
router.delete('/products/:id', ...admin, productController.removeProduct);

module.exports = router;
