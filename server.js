require('dotenv').config();
const express = require('express');
const path = require('path');
const cors = require('cors');
const session = require('express-session');
const { Pool } = require('pg');
const bcrypt = require('bcryptjs');

const app = express();
const PORT = process.env.PORT || 3000;


const log = {
    info: (msg, ...args) => console.log(`ℹ️  [INFO] ${msg}`, ...args),
    success: (msg, ...args) => console.log(`✅ [SUCCESS] ${msg}`, ...args),
    error: (msg, ...args) => console.error(`❌ [ERROR] ${msg}`, ...args),
    warn: (msg, ...args) => console.warn(`⚠️  [WARN] ${msg}`, ...args),
    debug: (msg, ...args) => console.log(`🔍 [DEBUG] ${msg}`, ...args),
    api: (method, path, ...args) => console.log(`📡 [API] ${method} ${path}`, ...args)
};

log.info('Iniciando servidor...');

app.use(cors({
    origin: '*',
    credentials: true
}));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use((req, res, next) => {
    log.api(req.method, req.path);
    next();
});

app.use(session({
    secret: process.env.SESSION_SECRET || 'tu_secreto_muy_seguro_cambiar_en_produccion',
    resave: false,
    saveUninitialized: false,
    cookie: {
        secure: process.env.NODE_ENV === 'production',
        maxAge: 1000 * 60 * 60 * 24
    }
}));

app.use(express.static(path.join(__dirname, 'public')));
log.info('Sirviendo archivos estáticos desde /public');

log.info('Configurando conexión a Supabase...');
log.debug('Host:', process.env.SUPABASE_HOST || 'aws-1-us-east-2.pooler.supabase.com');
log.debug('Port:', process.env.SUPABASE_PORT || 5432);
log.debug('User:', process.env.SUPABASE_USER || 'postgres.ifgnaqmolrswvwpzfqzw');

const pool = new Pool({
    connectionString: process.env.DATABASE_URL, // Usará la variable de entorno
    ssl: {
        rejectUnauthorized: false // Necesario para que no falle el certificado en Render
    },
    max: 3, 
    idleTimeoutMillis: 20000,
    connectionTimeoutMillis: 10000,
    allowExitOnIdle: true  
});

pool.on('error', (err, client) => {
    log.error('😿 Error inesperado del pool de conexiones:');
    log.error('Mensaje:', err.message);
    log.error('Código:', err.code);
    
});

process.on('SIGINT', async () => {
    log.warn('🔄 Recibido SIGINT, cerrando pool...');
    try {
        await pool.end();
        log.info('Pool cerrado correctamente');
    } catch (err) {
        log.error('Error al cerrar pool:', err.message);
    }
    process.exit(0);
});

process.on('SIGTERM', async () => {
    log.warn('🔄 Recibido SIGTERM, cerrando pool...');
    try {
        await pool.end();
        log.info('Pool cerrado correctamente');
    } catch (err) {
        log.error('Error al cerrar pool:', err.message);
    }
    process.exit(0);
});

pool.connect()
    .then(client => {
        log.success('Conexión exitosa a Supabase (PostgreSQL)');
        log.info('📊 Modo: Compatible con tablas POS');
        log.info('🔗 Session Pooler IPv4 activo (puerto 5432)');
        client.release();
    })
    .catch(err => {
        log.error('ERROR DE CONEXIÓN A SUPABASE:');
        log.error('Mensaje:', err.message);
        log.error('Código:', err.code);
        log.warn('⚠️  POSIBLES CAUSAS:');
        log.warn('   1. La base de datos está PAUSADA (ve al dashboard)');
        log.warn('   2. Password incorrecto en .env');
        log.warn('   3. Pool de conexiones agotado');
        log.warn('');
        log.info('💡 SOLUCIÓN: Ve a https://supabase.com/dashboard');
        log.info('   → Selecciona tu proyecto');
        log.info('   → Si dice "Paused", dale click para activarla');
    });

app.use((req, res, next) => {
    req.db = pool;
    next();
});

const Usuario = {
    create: async (nombre, email, password) => {
        log.debug('Usuario.create:', email);
        const hashedPassword = await bcrypt.hash(password, 10);
        const uid = Math.random().toString(16).substr(2, 8).toUpperCase();
        
        // Cambiamos 'contraseña' por 'contra' para coincidir con la base de datos
        const sql = `INSERT INTO usuarios (uid, correo, contra, sematary, fecha_registro) 
                     VALUES ($1, $2, $3, 0.00, CURRENT_TIMESTAMP) 
                     RETURNING id_usuario, correo, uid`;
        
        try {
            const result = await pool.query(sql, [uid, email, hashedPassword]);
            log.success('Usuario creado:', email, 'UID:', uid);
            return { 
                id: result.rows[0].id_usuario, 
                nombre: email.split('@')[0],
                email: result.rows[0].correo, 
                rol: 'cliente',
                uid: result.rows[0].uid
            };
        } catch (error) {
            log.error('Error al crear usuario:', error.message);
            throw error;
        }
    },
    
    findByEmail: async (email) => {
        log.debug('Usuario.findByEmail:', email);
        const result = await pool.query('SELECT * FROM usuarios WHERE correo = $1', [email]);
        if (result.rows[0]) {
            log.debug('Usuario encontrado:', email);
        } else {
            log.debug('Usuario no encontrado:', email);
        }
        return result.rows[0];
    },
    
    findById: async (id) => {
        log.debug('Usuario.findById:', id);
        const result = await pool.query(
            'SELECT id_usuario, correo, uid, sematary, fecha_registro FROM usuarios WHERE id_usuario = $1', 
            [id]
        );
        return result.rows[0];
    },
    
    comparePassword: async (plainPassword, hashedPassword) => {
        return await bcrypt.compare(plainPassword, hashedPassword);
    }
};

const Producto = {
    getAll: async () => {
        log.debug('Producto.getAll: Consultando tabla producto...');
        try {
            const sql = `SELECT 
                id_producto as id, 
                name_prod as nombre, 
                costo_uni as precio, 
                cantidad as stock,
                num_lote,
                caducidad_lote,
                imagen_url
            FROM producto 
            WHERE cantidad > 0
            ORDER BY name_prod`;
            
            const result = await pool.query(sql);
            log.success(`Productos obtenidos: ${result.rows.length}`);
            
            return result.rows.map(producto => {
                log.debug(`  - ${producto.nombre}: $${producto.precio} (Stock: ${producto.stock})`);
                const imagenFinal = producto.imagen_url 
                    ? producto.imagen_url 
                    : `https://placehold.co/250x250/0056b3/FFFFFF/png?text=${encodeURIComponent(producto.nombre)}`;

                return {
                    ...producto,
                    imagen_url: imagenFinal,
                    descripcion: `Lote: ${producto.num_lote} - Cad: ${producto.caducidad_lote}`,
                    categoria_nombre: 'General'
                };
            });
        } catch (error) {
            log.error('Error en Producto.getAll:', error.message);
            throw error;
        }
    },
    
    findById: async (id) => {
        log.debug('Producto.findById:', id);
        try {
            // CORRECCIÓN: Agregamos imagen_url a la consulta
            const sql = `SELECT 
                id_producto as id, 
                name_prod as nombre, 
                costo_uni as precio, 
                cantidad as stock,
                num_lote,
                caducidad_lote,
                imagen_url
            FROM producto 
            WHERE id_producto = $1`;
            
            const result = await pool.query(sql, [id]);
            
            if (result.rows[0]) {
                const prod = result.rows[0];
                log.debug(`  Producto encontrado: ${prod.nombre} (Stock: ${prod.stock})`);
                
                // CORRECCIÓN: Usamos la imagen real de la BD si existe
                prod.imagen_url = prod.imagen_url 
                    ? prod.imagen_url 
                    : `https://placehold.co/400x400/0056b3/FFFFFF/png?text=${encodeURIComponent(prod.nombre)}`;
                    
                prod.descripcion = `Lote: ${prod.num_lote} - Caducidad: ${prod.caducidad_lote}`;
                return prod;
            } else {
                log.warn(`  Producto ${id} no encontrado`);
                return null;
            }
        } catch (error) {
            log.error('Error en Producto.findById:', error.message);
            throw error;
        }
    },
    
    updateStock: async (productId, changeInQuantity, client) => {
        log.debug(`Producto.updateStock: ID=${productId}, Change=${changeInQuantity}`);
        const db = client || pool;
        const sql = 'UPDATE producto SET cantidad = cantidad + $1 WHERE id_producto = $2 AND cantidad + $1 >= 0';
        
        try {
            const result = await db.query(sql, [changeInQuantity, productId]);
            if (result.rowCount === 0) {
                log.error(`Stock insuficiente para producto ${productId}`);
                throw new Error(`Stock insuficiente para el producto ID ${productId}.`);
            }
            log.success(`Stock actualizado: Producto ${productId}, Cambio: ${changeInQuantity}`);
            return true;
        } catch (error) {
            log.error('Error al actualizar stock:', error.message);
            throw error;
        }
    }
};
const Pedido = {
    create: async (usuarioId, items, metodoPago, total, direccionEnvio) => {
        log.debug('Pedido.create: Iniciando transacción...');
        log.debug('  Usuario:', usuarioId);
        log.debug('  Items:', items.length);
        log.debug('  Total:', total);
        
        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            log.debug('  Transacción iniciada');
    
            const ventaResult = await client.query(
                'INSERT INTO venta (fecha, id_cajero, total) VALUES (CURRENT_TIMESTAMP, $1, $2) RETURNING id_venta',
                [1, total] 
            );
            const ventaId = ventaResult.rows[0].id_venta;
            log.debug(`  Venta creada: ID=${ventaId}`);

            for (const item of items) {
                const subtotal = item.precio * item.cantidad;
                log.debug(`    Detalle: ${item.nombre} x${item.cantidad} = $${subtotal}`);
                
                await client.query(
                    `INSERT INTO detalle_venta (id_venta, id_producto, cantidad, precio_unitario, subtotal) 
                     VALUES ($1, $2, $3, $4, $5)`,
                    [ventaId, item.id, item.cantidad, item.precio, subtotal]
                );
                
                await Producto.updateStock(item.id, -item.cantidad, client);
            }

            await client.query('COMMIT');
            log.success(`Pedido #${ventaId} completado: $${total}`);
            
            return { 
                id: ventaId, 
                usuario_id: usuarioId, 
                total: total, 
                estado: 'procesando',
                metodo_pago: metodoPago,
                direccion_envio: direccionEnvio
            };
        } catch (error) {
            await client.query('ROLLBACK');
            log.error('Error en transacción, ROLLBACK ejecutado');
            log.error('Detalle:', error.message);
            throw error;
        } finally {
            client.release();
            log.debug('  Cliente liberado');
        }
    },
    
    findByUsuario: async (usuarioId) => {
        log.debug('Pedido.findByUsuario:', usuarioId);
        try {
            const sql = `SELECT 
                v.id_venta as id, 
                v.fecha as fecha_pedido,
                v.total,
                'procesando' as estado,
                'web' as metodo_pago
            FROM venta v
            WHERE v.id_cajero = 1
            ORDER BY v.fecha DESC
            LIMIT 20`;
            
            const result = await pool.query(sql);
            log.debug(`  Pedidos encontrados: ${result.rows.length}`);
            return result.rows;
        } catch (error) {
            log.error('Error en Pedido.findByUsuario:', error.message);
            return [];
        }
    }
};

const authController = {
    register: async (req, res) => {
        const { nombre, email, password } = req.body;
        log.api('POST', '/api/auth/register', { email, nombre });
        
        if (!nombre || !email || !password) {
            log.warn('Registro fallido: campos faltantes');
            return res.status(400).json({ error: 'Todos los campos son obligatorios.' });
        }
        
        try {
            const existente = await Usuario.findByEmail(email);
            if (existente) {
                log.warn('Registro fallido: correo ya existe');
                return res.status(409).json({ error: 'El correo ya está registrado.' });
            }
            
            const nuevoUsuario = await Usuario.create(nombre, email, password);
            req.session.userId = nuevoUsuario.id;
            req.session.userRole = nuevoUsuario.rol;
            
            log.success(`Usuario registrado: ${email}`);
            res.status(201).json({ 
                mensaje: 'Registro exitoso', 
                usuario: nuevoUsuario
            });
        } catch (error) {
            log.error('Error en register:', error.message);
            res.status(500).json({ error: 'Error en el servidor' });
        }
    },
    
    login: async (req, res) => {
        const { email, password } = req.body;
        log.api('POST', '/api/auth/login', { email });
        
        if (!email || !password) {
            log.warn('Login fallido: campos faltantes');
            return res.status(400).json({ error: 'Email y contraseña son obligatorios.' });
        }
        
        try {
            const usuario = await Usuario.findByEmail(email);
            
            if (!usuario) {
                log.warn('Login fallido: usuario no existe');
                return res.status(401).json({ error: 'Credenciales incorrectas.' });
            }
            
            // La base de datos devuelve la columna como 'contra', no 'contraseña'
            const passwordMatch = await Usuario.comparePassword(password, usuario.contra);
            
            if (!passwordMatch) {
                log.warn('Login fallido: contraseña incorrecta');
                return res.status(401).json({ error: 'Credenciales incorrectas.' });
            }
            
            req.session.userId = usuario.id_usuario;
            req.session.userRole = 'cliente';
            
            log.success(`Login exitoso: ${email}`);
            res.status(200).json({ 
                mensaje: 'Inicio de sesión exitoso', 
                usuario: { 
                    id: usuario.id_usuario, 
                    nombre: email.split('@')[0],
                    email: usuario.correo, 
                    rol: 'cliente' 
                } 
            });
        } catch (error) {
            log.error('Error en login:', error.message);
            res.status(500).json({ error: 'Error en el servidor' });
        }
    },
    
    logout: (req, res) => {
        log.api('POST', '/api/auth/logout');
        req.session.destroy(err => {
            if (err) {
                log.error('Error al cerrar sesión:', err.message);
                return res.status(500).json({ error: 'Error al cerrar sesión' });
            }
            res.clearCookie('connect.sid');
            log.success('Sesión cerrada');
            res.status(200).json({ mensaje: 'Sesión cerrada' });
        });
    },
    
    checkAuth: async (req, res) => {
        log.api('GET', '/api/auth/check');
        
        if (!req.session.userId) {
            log.debug('No autenticado');
            return res.status(200).json({ autenticado: false });
        }
        
        try {
            const usuario = await Usuario.findById(req.session.userId);
            
            if (!usuario) {
                log.debug('Usuario no encontrado en sesión');
                return res.status(200).json({ autenticado: false });
            }
            
            log.debug('Usuario autenticado:', usuario.correo);
            res.status(200).json({ 
                autenticado: true, 
                usuario: { 
                    id: usuario.id_usuario, 
                    nombre: usuario.correo.split('@')[0],
                    email: usuario.correo, 
                    rol: 'cliente' 
                } 
            });
        } catch (error) {
            log.error('Error en checkAuth:', error.message);
            res.status(500).json({ error: 'Error en el servidor' });
        }
    }
};

const carritoController = {
    getCarrito: (req) => {
        return req.session.carrito || [];
    },
    
    verCarrito: (req, res) => {
        const carrito = carritoController.getCarrito(req);
        log.api('GET', '/api/cliente/carrito', `${carrito.length} items`);
        res.status(200).json({ carrito });
    },
    
    agregarAlCarrito: async (req, res) => {
        // CORRECCIÓN: Leemos 'producto_id' (que es lo que envía el frontend) en vez de 'id'
        const { producto_id, cantidad } = req.body; 
        const productoId = parseInt(producto_id, 10);
        const cant = parseInt(cantidad, 10) || 1;
        
        log.api('POST', '/api/cliente/carrito/agregar', { id: productoId, cantidad: cant });
        
        try {
            // Validación de ID válido
            if (isNaN(productoId)) {
                return res.status(400).json({ error: 'ID de producto no válido.' });
            }

            const producto = await Producto.findById(productoId);
            
            if (!producto) {
                log.warn('Producto no encontrado:', productoId);
                return res.status(404).json({ error: 'Producto no encontrado.' });
            }
            
            if (producto.stock < cant) {
                log.warn(`Stock insuficiente: ${producto.nombre} (Disponible: ${producto.stock})`);
                return res.status(400).json({ 
                    error: `Stock insuficiente. Disponible: ${producto.stock}` 
                });
            }
            
            let carrito = carritoController.getCarrito(req);
            const itemExistente = carrito.find(item => item.id === productoId);
            
            if (itemExistente) {
                const nuevaCantidad = itemExistente.cantidad + cant;
                if (producto.stock < nuevaCantidad) {
                    return res.status(400).json({ 
                        error: `Stock insuficiente. Disponible: ${producto.stock}, en carrito: ${itemExistente.cantidad}` 
                    });
                }
                itemExistente.cantidad += cant;
                log.debug(`Cantidad actualizada en carrito: ${producto.nombre} x${nuevaCantidad}`);
            } else {
                carrito.push({ 
                    id: producto.id, 
                    nombre: producto.nombre, 
                    precio: producto.precio, 
                    cantidad: cant, 
                    imagen_url: producto.imagen_url 
                });
                log.debug(`Producto agregado al carrito: ${producto.nombre} x${cant}`);
            }
            
            req.session.carrito = carrito;
            log.success(`Carrito actualizado: ${carrito.length} items`);
            
            res.status(200).json({ 
                mensaje: 'Producto agregado', 
                carrito: req.session.carrito 
            });
        } catch (error) {
            log.error('Error en agregarAlCarrito:', error.message);
            res.status(500).json({ error: 'Error al agregar al carrito.' });
        }
    },
    
    actualizarCantidad: async (req, res) => {
        const { id } = req.params;
        const { cantidad } = req.body;
        const productoId = parseInt(id, 10);
        const nuevaCantidad = parseInt(cantidad, 10);
        
        log.api('PUT', `/api/cliente/carrito/actualizar/${id}`, { cantidad: nuevaCantidad });
        
        let carrito = carritoController.getCarrito(req);
        const itemIndex = carrito.findIndex(item => item.id === productoId);
        
        if (itemIndex === -1) {
            log.warn('Producto no en carrito:', productoId);
            return res.status(404).json({ error: 'Producto no en carrito.' });
        }

        if (nuevaCantidad <= 0) {
            carrito.splice(itemIndex, 1);
            log.debug('Producto eliminado del carrito');
        } else {
            try {
                const producto = await Producto.findById(productoId);
                
                if (producto.stock < nuevaCantidad) {
                    return res.status(400).json({ 
                        error: `Stock insuficiente. Disponible: ${producto.stock}` 
                    });
                }
                
                carrito[itemIndex].cantidad = nuevaCantidad;
                log.debug(`Cantidad actualizada: ${producto.nombre} x${nuevaCantidad}`);
            } catch (error) {
                log.error('Error en actualizarCantidad:', error.message);
                return res.status(500).json({ error: 'Error al actualizar cantidad.' });
            }
        }
        
        req.session.carrito = carrito;
        res.status(200).json({ mensaje: 'Cantidad actualizada', carrito });
    },
    
    eliminarDelCarrito: (req, res) => {
        const { id } = req.params;
        log.api('DELETE', `/api/cliente/carrito/eliminar/${id}`);
        
        let carrito = carritoController.getCarrito(req);
        req.session.carrito = carrito.filter(item => item.id !== parseInt(id, 10));
        log.debug('Producto eliminado del carrito');
        
        res.status(200).json({ 
            mensaje: 'Producto eliminado', 
            carrito: req.session.carrito 
        });
    }
};

const pagoController = {
    procesarPedido: async (req, res) => {
        const usuarioId = req.session.userId;
        const carrito = req.session.carrito;
        const { metodoPago, direccionEnvio } = req.body;
        
        log.api('POST', '/api/cliente/pedido', { usuario: usuarioId, items: carrito?.length });
        
        if (!carrito || carrito.length === 0) {
            log.warn('Carrito vacío');
            return res.status(400).json({ error: 'El carrito está vacío.' });
        }
        
        try {
            let totalCalculado = 0;
            
            for (const item of carrito) {
                const productoDB = await Producto.findById(item.id);
                
                if (productoDB.stock < item.cantidad) {
                    log.warn(`Stock insuficiente: ${productoDB.nombre}`);
                    throw new Error(`Stock insuficiente para ${productoDB.nombre}.`);
                }
                
                totalCalculado += productoDB.precio * item.cantidad;
                item.precio = productoDB.precio;
            }
            
            const nuevoPedido = await Pedido.create(
                usuarioId, 
                carrito, 
                metodoPago, 
                totalCalculado, 
                direccionEnvio
            );
            
            req.session.carrito = [];
            log.success(`🎉 Pedido completado: #${nuevoPedido.id} - $${totalCalculado}`);
            
            res.status(201).json({ 
                mensaje: 'Pedido realizado con éxito', 
                pedido: nuevoPedido 
            });
        } catch (error) {
            log.error('Error en procesarPedido:', error.message);
            res.status(error.message.includes('Stock') ? 409 : 500).json({ 
                error: error.message 
            });
        }
    }
};

const clienteController = {
    getProductos: async (req, res) => {
        log.api('GET', '/api/cliente/productos');
        try {
            const productos = await Producto.getAll();
            res.status(200).json(productos);
        } catch (error) {
            log.error('Error en getProductos:', error.message);
            res.status(500).json({ error: 'Error al obtener productos' });
        }
    },
    
    getProductoById: async (req, res) => {
        log.api('GET', `/api/cliente/productos/${req.params.id}`);
        try {
            const producto = await Producto.findById(req.params.id);
            
            if (!producto) {
                return res.status(404).json({ error: 'Producto no encontrado' });
            }
            
            res.status(200).json({
                id_producto: producto.id,
                name_prod: producto.nombre,
                costo_uni: producto.precio,
                cantidad: producto.stock,
                imagen_url: producto.imagen_url,
                descripcion: producto.descripcion || 'Sin descripción disponible'
            });
        } catch (error) {
            log.error('Error en getProductoById:', error.message);
            res.status(500).json({ error: 'Error al obtener el producto' });
        }
    },
    
    getHistorialCompras: async (req, res) => {
        log.api('GET', '/api/cliente/historial');
        try {
            const historial = await Pedido.findByUsuario(req.session.userId);
            res.status(200).json(historial);
        } catch (error) {
            log.error('Error en getHistorialCompras:', error.message);
            res.status(500).json({ error: 'Error al obtener historial' });
        }
    }
};

const isAuthenticated = (req, res, next) => {
    if (req.session.userId) return next();
    log.warn('Acceso no autorizado');
    res.status(401).json({ error: 'Acceso denegado. Debes iniciar sesión.' });
};

app.post('/api/auth/register', authController.register);
app.post('/api/auth/login', authController.login);
app.post('/api/auth/logout', authController.logout);
app.get('/api/auth/check', authController.checkAuth);

app.get('/api/cliente/productos', clienteController.getProductos);
app.get('/api/cliente/productos/:id', clienteController.getProductoById);

app.get('/api/cliente/carrito', isAuthenticated, carritoController.verCarrito);
app.post('/api/cliente/carrito/agregar', isAuthenticated, carritoController.agregarAlCarrito);
app.put('/api/cliente/carrito/actualizar/:id', isAuthenticated, carritoController.actualizarCantidad);
app.delete('/api/cliente/carrito/eliminar/:id', isAuthenticated, carritoController.eliminarDelCarrito);

app.post('/api/cliente/pedido', isAuthenticated, pagoController.procesarPedido);
app.get('/api/cliente/historial', isAuthenticated, clienteController.getHistorialCompras);
app.get('/producto', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'producto.html'));
});

app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
    console.log(`Servidor corriendo en el puerto ${PORT}`);
});

/* =================================================================
   NOTAS
================================================================= */
// ✅ Puerto: 5432 (Session Pooler IPv4) -bynd
// ✅ Pool optimizado: max 3 conexiones (plan gratuito) -bynd
// ✅ Manejo de errores mejorado: no crashea si Supabase cierra conexión -bynd
// ✅ Tablas del POS: producto, venta, detalle_venta, usuarios -bynd
// ✅ Logging extensivo con emojis -bynd
// ✅ Stock sincronizado con POS -bynd
// ✅ Ventas web guardan en tabla venta (id_cajero=1) -bynd
//
// ⚠️  SI SALE ERROR {:shutdown, :db_termination}:
//    1. Ve a https://supabase.com/dashboard
//    2. Verifica que tu BD NO esté pausada
//    3. Si dice "Paused", actívala
//    4. Reinicia tu servidor
//
// chintrolas niggi! 🐱 -bynd[DEBUG] No autenticado
