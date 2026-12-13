//
// AUTO-GENERATED FILE, DO NOT MODIFY!
//

// ignore_for_file: unused_element
import 'package:built_value/built_value.dart';
import 'package:built_value/serializer.dart';

part 'legal_hold_response_recovery_copies.g.dart';

/// Counts of private recovery copies associated with this hold. A null value means the counts are unavailable.
///
/// Properties:
/// * [protected]
/// * [pending]
/// * [irrecoverable]
@BuiltValue()
abstract class LegalHoldResponseRecoveryCopies implements Built<LegalHoldResponseRecoveryCopies, LegalHoldResponseRecoveryCopiesBuilder> {
  @BuiltValueField(wireName: r'protected')
  int get protected;

  @BuiltValueField(wireName: r'pending')
  int get pending;

  @BuiltValueField(wireName: r'irrecoverable')
  int get irrecoverable;

  LegalHoldResponseRecoveryCopies._();

  factory LegalHoldResponseRecoveryCopies([void updates(LegalHoldResponseRecoveryCopiesBuilder b)]) = _$LegalHoldResponseRecoveryCopies;

  @BuiltValueHook(initializeBuilder: true)
  static void _defaults(LegalHoldResponseRecoveryCopiesBuilder b) => b;

  @BuiltValueSerializer(custom: true)
  static Serializer<LegalHoldResponseRecoveryCopies> get serializer => _$LegalHoldResponseRecoveryCopiesSerializer();
}

class _$LegalHoldResponseRecoveryCopiesSerializer implements PrimitiveSerializer<LegalHoldResponseRecoveryCopies> {
  @override
  final Iterable<Type> types = const [LegalHoldResponseRecoveryCopies, _$LegalHoldResponseRecoveryCopies];

  @override
  final String wireName = r'LegalHoldResponseRecoveryCopies';

  Iterable<Object?> _serializeProperties(
    Serializers serializers,
    LegalHoldResponseRecoveryCopies object, {
    FullType specifiedType = FullType.unspecified,
  }) sync* {
    yield r'protected';
    yield serializers.serialize(
      object.protected,
      specifiedType: const FullType(int),
    );
    yield r'pending';
    yield serializers.serialize(
      object.pending,
      specifiedType: const FullType(int),
    );
    yield r'irrecoverable';
    yield serializers.serialize(
      object.irrecoverable,
      specifiedType: const FullType(int),
    );
  }

  @override
  Object serialize(
    Serializers serializers,
    LegalHoldResponseRecoveryCopies object, {
    FullType specifiedType = FullType.unspecified,
  }) {
    return _serializeProperties(serializers, object, specifiedType: specifiedType).toList();
  }

  void _deserializeProperties(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
    required List<Object?> serializedList,
    required LegalHoldResponseRecoveryCopiesBuilder result,
    required List<Object?> unhandled,
  }) {
    for (var i = 0; i < serializedList.length; i += 2) {
      final key = serializedList[i] as String;
      final value = serializedList[i + 1];
      switch (key) {
        case r'protected':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(int),
          ) as int;
          result.protected = valueDes;
          break;
        case r'pending':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(int),
          ) as int;
          result.pending = valueDes;
          break;
        case r'irrecoverable':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(int),
          ) as int;
          result.irrecoverable = valueDes;
          break;
        default:
          unhandled.add(key);
          unhandled.add(value);
          break;
      }
    }
  }

  @override
  LegalHoldResponseRecoveryCopies deserialize(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
  }) {
    final result = LegalHoldResponseRecoveryCopiesBuilder();
    final serializedList = (serialized as Iterable<Object?>).toList();
    final unhandled = <Object?>[];
    _deserializeProperties(
      serializers,
      serialized,
      specifiedType: specifiedType,
      serializedList: serializedList,
      unhandled: unhandled,
      result: result,
    );
    return result.build();
  }
}
