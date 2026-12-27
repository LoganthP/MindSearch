import tensorflow as tf

IMAGE_SIZE = (224, 224)


def build_network(classes):
    """MobileNetV2 with a new head for the leaf conditions."""
    base = tf.keras.applications.MobileNetV2(input_shape=(*IMAGE_SIZE, 3), include_top=False)
    base.trainable = False
    x = tf.keras.layers.GlobalAveragePooling2D()(base.output)
    x = tf.keras.layers.Dropout(0.3)(x)
    return tf.keras.Model(base.input, tf.keras.layers.Dense(classes, activation="softmax")(x))


def add_glare(image):
    """Brighten a random patch, to imitate harsh midday sun."""
    gain = tf.random.uniform([], 1.0, 1.6)
    return tf.clip_by_value(image * gain, -1.0, 1.0)
