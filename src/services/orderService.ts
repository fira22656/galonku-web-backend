import { db } from '../config/db.js';

export const createOrder = async (
  userId: number,
  items: { productId: number; quantity: number }[],
  deliveryAddress?: string,
  notes?: string,
  paymentMethod: string = 'cod',
  deliveryMethod: string = 'DELIVERY'
) => {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();

    let itemsSubtotal = 0;
    const validatedItems: { productId: number; quantity: number; price: number }[] = [];

    for (const item of items) {
      const [prodRows]: any = await connection.query(
        'SELECT id, price, stock FROM product WHERE id = ?',
        [item.productId]
      );
      if (prodRows.length === 0) {
        throw new Error(`Produk dengan ID ${item.productId} tidak ditemukan`);
      }
      const realPrice = Number(prodRows[0].price);
      const qty = Number(item.quantity);
      itemsSubtotal += realPrice * qty;
      validatedItems.push({ productId: item.productId, quantity: qty, price: realPrice });
    }

    const mode = deliveryMethod.toUpperCase() === 'PICKUP' ? 'PICKUP' : 'DELIVERY';
    const shippingFee = mode === 'DELIVERY' ? 5000 : 0;
    const totalAmount = itemsSubtotal + shippingFee;

    const [orderResult]: any = await connection.query(
      `INSERT INTO \`order\` 
       (userId, totalAmount, deliveryMethod, shippingFee, deliveryAddress, notes, paymentMethod, paymentStatus, status, createdAt) 
       VALUES (?, ?, ?, ?, ?, ?, ?, 'UNPAID', 'PENDING', NOW())`,
      [userId, totalAmount, mode, shippingFee, deliveryAddress || 'Ambil di Depo GalonKu', notes || '', paymentMethod]
    );

    const orderId = orderResult.insertId;

    for (const item of validatedItems) {
      await connection.query(
        'INSERT INTO orderitem (orderId, productId, quantity, price) VALUES (?, ?, ?, ?)',
        [orderId, item.productId, item.quantity, item.price]
      );
      // Kurangi stok produk otomatis
      await connection.query('UPDATE product SET stock = GREATEST(stock - ?, 0) WHERE id = ?', [
        item.quantity,
        item.productId,
      ]);
    }

    await connection.commit();
    return { orderId, itemsSubtotal, shippingFee, totalAmount, deliveryMethod: mode };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};

export const saveMidtransPaymentInfo = async (
  orderId: number,
  midtransOrderId: string,
  paymentInfo: any
) => {
  await db.query(
    'UPDATE `order` SET midtransOrderId = ?, paymentInfo = ? WHERE id = ?',
    [midtransOrderId, JSON.stringify(paymentInfo), orderId]
  );
};

export const getAllOrders = async (status?: string) => {
  let query = `
    SELECT o.*, u.name AS customerName, u.phone AS customerPhone, c.name AS courierName, c.phone AS courierPhone
    FROM \`order\` o
    LEFT JOIN user u ON o.userId = u.id
    LEFT JOIN couriers c ON o.courierId = c.id
  `;
  const params: any[] = [];

  if (status) {
    query += ' WHERE o.status = ?';
    params.push(status);
  }
  query += ' ORDER BY o.createdAt DESC';

  const [orders]: any = await db.query(query, params);
  const [items]: any = await db.query(`
    SELECT oi.*, p.name AS productName 
    FROM orderitem oi 
    LEFT JOIN product p ON oi.productId = p.id
  `);

  return orders.map((order: any) => ({
    ...order,
    items: items.filter((item: any) => item.orderId === order.id),
  }));
};

export const getOrderById = async (orderId: number) => {
  const [orders]: any = await db.query(
    `SELECT o.*, u.name AS customerName, u.phone AS customerPhone, c.name AS courierName, c.phone AS courierPhone
     FROM \`order\` o
     LEFT JOIN user u ON o.userId = u.id
     LEFT JOIN couriers c ON o.courierId = c.id
     WHERE o.id = ?`,
    [orderId]
  );
  if (orders.length === 0) return null;

  const [items]: any = await db.query(
    `SELECT oi.*, p.name AS productName 
     FROM orderitem oi 
     LEFT JOIN product p ON oi.productId = p.id 
     WHERE oi.orderId = ?`,
    [orderId]
  );
  return {
    ...orders[0],
    items,
  };
};

export const updateOrderStatus = async (orderId: number, status: string, paymentStatus?: string) => {
  if (paymentStatus) {
    const [result]: any = await db.query(
      'UPDATE `order` SET status = ?, paymentStatus = ? WHERE id = ?',
      [status.toUpperCase(), paymentStatus.toUpperCase(), orderId]
    );
    return result.affectedRows > 0;
  }
  const [result]: any = await db.query(
    'UPDATE `order` SET status = ? WHERE id = ?',
    [status.toUpperCase(), orderId]
  );
  return result.affectedRows > 0;
};

export const deleteOrder = async (orderId: number) => {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    await connection.query('DELETE FROM orderitem WHERE orderId = ?', [orderId]);
    const [result]: any = await connection.query('DELETE FROM `order` WHERE id = ?', [orderId]);
    await connection.commit();
    return result.affectedRows > 0;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};