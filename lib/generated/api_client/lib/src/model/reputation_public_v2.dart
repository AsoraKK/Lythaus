//
// AUTO-GENERATED FILE, DO NOT MODIFY!
//

// ignore_for_file: unused_element
import 'package:built_value/built_value.dart';
import 'package:built_value/serializer.dart';

part 'reputation_public_v2.g.dart';

/// Public reputation output contains only the approved categorical level and its label. Enforcement status, scoring pillars, policy metadata, blockers, and evaluation timestamps are owner-only.
///
/// Properties:
/// * [userId]
/// * [level]
/// * [levelName]
@BuiltValue()
abstract class ReputationPublicV2 implements Built<ReputationPublicV2, ReputationPublicV2Builder> {
  @BuiltValueField(wireName: r'userId')
  String get userId;

  @BuiltValueField(wireName: r'level')
  int get level;

  @BuiltValueField(wireName: r'levelName')
  String get levelName;

  ReputationPublicV2._();

  factory ReputationPublicV2([void updates(ReputationPublicV2Builder b)]) = _$ReputationPublicV2;

  @BuiltValueHook(initializeBuilder: true)
  static void _defaults(ReputationPublicV2Builder b) => b;

  @BuiltValueSerializer(custom: true)
  static Serializer<ReputationPublicV2> get serializer => _$ReputationPublicV2Serializer();
}

class _$ReputationPublicV2Serializer implements PrimitiveSerializer<ReputationPublicV2> {
  @override
  final Iterable<Type> types = const [ReputationPublicV2, _$ReputationPublicV2];

  @override
  final String wireName = r'ReputationPublicV2';

  Iterable<Object?> _serializeProperties(
    Serializers serializers,
    ReputationPublicV2 object, {
    FullType specifiedType = FullType.unspecified,
  }) sync* {
    yield r'userId';
    yield serializers.serialize(
      object.userId,
      specifiedType: const FullType(String),
    );
    yield r'level';
    yield serializers.serialize(
      object.level,
      specifiedType: const FullType(int),
    );
    yield r'levelName';
    yield serializers.serialize(
      object.levelName,
      specifiedType: const FullType(String),
    );
  }

  @override
  Object serialize(
    Serializers serializers,
    ReputationPublicV2 object, {
    FullType specifiedType = FullType.unspecified,
  }) {
    return _serializeProperties(serializers, object, specifiedType: specifiedType).toList();
  }

  void _deserializeProperties(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
    required List<Object?> serializedList,
    required ReputationPublicV2Builder result,
    required List<Object?> unhandled,
  }) {
    for (var i = 0; i < serializedList.length; i += 2) {
      final key = serializedList[i] as String;
      final value = serializedList[i + 1];
      switch (key) {
        case r'userId':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(String),
          ) as String;
          result.userId = valueDes;
          break;
        case r'level':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(int),
          ) as int;
          result.level = valueDes;
          break;
        case r'levelName':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(String),
          ) as String;
          result.levelName = valueDes;
          break;
        default:
          unhandled.add(key);
          unhandled.add(value);
          break;
      }
    }
  }

  @override
  ReputationPublicV2 deserialize(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
  }) {
    final result = ReputationPublicV2Builder();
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
